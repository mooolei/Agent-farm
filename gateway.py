"""Match a loopback TCP connection to the Linux account which opened it.

Pass the accepted socket itself to that account over a kernel-identified Unix
connection. The switch never reads an HTTP request or a personal response.
"""

import argparse
import os
from pathlib import Path
import selectors
import signal
import socket
import stat
import threading

from town import load_accounts, login_name, peer_uid


VIEW_DIR = Path("/run/agent-town-root-view")


def is_root_viewer(uid):
    """systemd creates this dedicated RuntimeDirectory under root-owned /run."""
    if uid <= 0:
        return False
    try:
        info = VIEW_DIR.lstat()
    except OSError:
        return False
    return stat.S_ISDIR(info.st_mode) and info.st_uid == uid and not info.st_mode & 0o022


def client_uid(sock):
    """Look up the connecting end, never the listening end of the TCP pair."""
    host, port = sock.getpeername()
    local, ours = sock.getsockname()
    if host != "127.0.0.1" or local != "127.0.0.1":
        return None
    for filename, addr in (
        ("/proc/net/tcp", "0100007F"),
        ("/proc/net/tcp6", "0000000000000000FFFF00000100007F"),
    ):
        try:
            with open(filename) as stream:
                for line in stream:
                    row = line.split()
                    if row[1:4] == [f"{addr}:{port:04X}", f"{addr}:{ours:04X}", "01"]:
                        return int(row[7])
        except (OSError, ValueError, IndexError):
            continue
    return None


def unavailable(sock):
    body = "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>Agent 农场</title><p>暂未连接到你的农场。请用自己的账号登录服务器，稍后刷新。</p>".encode()
    try:
        sock.settimeout(0.1)
        sock.sendall(
            b"HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/html; charset=utf-8\r\n"
            b"Cache-Control: no-store\r\nConnection: close\r\nRetry-After: 3\r\n"
            b"Content-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\n"
            + f"Content-Length: {len(body)}\r\n\r\n".encode()
            + body
        )
    except OSError:
        pass


class Gateway:
    def __init__(self, path, port, accounts=None, *, include_root=False):
        self.include_root = include_root and accounts is None
        self.accounts = accounts
        self.path = path
        self.identity = None
        self.routes = {}
        self.poll = selectors.DefaultSelector()
        self.tcp = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.unix = socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        try:
            parent = path.parent.stat()
            if (
                not path.is_absolute()
                or path.resolve() != path
                or parent.st_uid != os.getuid()
                or parent.st_mode & 0o022
            ):
                raise PermissionError("insecure gateway directory")
            self.tcp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self.tcp.bind(("127.0.0.1", port))
            self.unix.bind(str(path))
            self.identity = path.lstat()
            path.chmod(0o666)
            for sock in (self.tcp, self.unix):
                sock.listen(128)
                sock.setblocking(False)
                self.poll.register(sock, selectors.EVENT_READ)
        except BaseException:
            self.close()
            raise

    def remove(self, uid, conn):
        if self.routes.get(uid) is conn:
            self.routes.pop(uid)
            self.poll.unregister(conn)
            conn.close()

    def register(self):
        conn, _ = self.unix.accept()
        try:
            uid = peer_uid(conn)
            if self.include_root and is_root_viewer(uid):
                uid = 0
            elif uid == 0:
                return  # The root reader never handles HTTP.
            else:
                name = login_name(uid)
                if not name or (self.accounts is not None and self.accounts.get(uid) != name):
                    return
            conn.setblocking(False)
            old = self.routes.get(uid)
            if old is not None:
                # A live collector retains its route. Two workers must never alternate.
                try:
                    if not old.recv(1, socket.MSG_PEEK):
                        self.remove(uid, old)
                except BlockingIOError:
                    return
                except OSError:
                    self.remove(uid, old)
                if uid in self.routes:
                    return
            self.poll.register(conn, selectors.EVENT_READ, uid)
            self.routes[uid] = conn
        finally:
            if conn not in self.routes.values():
                conn.close()

    def dispatch(self):
        conn, _ = self.tcp.accept()
        with conn:
            uid = client_uid(conn)
            route = self.routes.get(uid)
            if route is not None:
                try:
                    if socket.send_fds(route, [b"F"], [conn.fileno()]) == 1:
                        return
                except BlockingIOError:
                    pass
                except OSError:
                    self.remove(uid, route)
            unavailable(conn)

    def serve(self, stop):
        while not stop.is_set():
            for key, _ in self.poll.select(0.25):
                try:
                    if key.fileobj is self.unix:
                        self.register()
                    elif key.fileobj is self.tcp:
                        self.dispatch()
                    else:
                        # No worker-to-gateway payloads are ever expected.
                        self.remove(key.data, key.fileobj)
                except (OSError, ValueError):
                    continue

    def close(self):
        self.poll.close()
        self.tcp.close()
        self.unix.close()
        for conn in self.routes.values():
            conn.close()
        if self.identity is not None:
            try:
                if os.path.samestat(self.identity, self.path.lstat()):
                    self.path.unlink()
            except FileNotFoundError:
                pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8799)
    parser.add_argument("--members", type=Path)
    parser.add_argument("--include-root", action="store_true")
    args = parser.parse_args()
    if args.include_root and args.members:
        parser.error("root 需要使用全体登录账号模式")
    if os.getuid() == 0 or os.getuid() != os.geteuid() or not 1024 <= args.port <= 65535:
        parser.error("请使用专用普通账号和有效的非特权端口")
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    os.umask(0o077)
    accounts = load_accounts(args.members.read_bytes()) if args.members else None
    switch = Gateway(args.socket, args.port, accounts, include_root=args.include_root)
    try:
        print("Agent 小镇入口 127.0.0.1", args.port, flush=True)
        switch.serve(stop)
    finally:
        switch.close()


if __name__ == "__main__":
    main()
