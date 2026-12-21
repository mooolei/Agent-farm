"""Local, ephemeral neighborhood directory. No access to personal sensors."""

import argparse
import os
import signal
import socket
import socketserver
import threading
import time
from pathlib import Path

from town import (
    LEASE,
    MAX_FARMS,
    MAX_REQUEST,
    TIMEOUT,
    WITHDRAW,
    decode,
    encode,
    peer_uid,
    login_name,
    load_accounts,
    valid_report,
)


class Registry:
    def __init__(self, accounts, *, include_root=False):
        self.include_root = include_root and accounts is None
        self.accounts = accounts
        self.entries = {}
        self.lock = threading.Lock()

    def _expire(self, now):
        for user, (end, _) in list(self.entries.items()):
            if end <= now:
                del self.entries[user]

    def expire(self):
        with self.lock:
            self._expire(time.monotonic())

    def name(self, uid):
        if uid == 0:
            return "root" if self.include_root else None
        return login_name(uid) if self.accounts is None else self.accounts.get(uid)

    def accept(self, uid, report):
        name = self.name(uid)
        if not name:
            raise PermissionError("not enrolled")
        if report != WITHDRAW and not valid_report(report):
            raise ValueError("invalid report")
        with self.lock:
            now = time.monotonic()
            self._expire(now)
            if report == WITHDRAW:
                self.entries.pop(uid, None)
                return []
            if uid not in self.entries and len(self.entries) >= MAX_FARMS:
                raise ValueError("directory is full")
            self.entries[uid] = (now + LEASE, {"name": name, **report})
            return [entry for user, (_, entry) in self.entries.items() if user != uid]


class Request(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(TIMEOUT)
            uid = peer_uid(self.request)
            raw = self.request.recv(MAX_REQUEST + 1)
            neighbors = self.server.directory.accept(uid, decode(raw, MAX_REQUEST))
            self.request.sendall(encode(neighbors))
        except (OSError, ValueError, RecursionError):
            # Reject bad packets without logging the sender or untrusted payload.
            pass


class TownServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    socket_type = socket.SOCK_SEQPACKET
    request_queue_size = MAX_FARMS
    daemon_threads = True

    def __init__(self, path, accounts, *, include_root=False):
        self.directory = Registry(accounts, include_root=include_root)
        self.pending = {}
        self.guard = threading.Lock()
        parent = path.parent.stat()
        if (
            not path.is_absolute()
            or path.resolve() != path
            or parent.st_uid != os.getuid()
            or parent.st_mode & 0o022
        ):
            raise PermissionError("registry requires a protected, owned runtime directory")
        super().__init__(str(path), Request)
        self.identity = path.lstat()
        path.chmod(0o666)  # Only enrolled kernel credentials pass verify_request.

    def verify_request(self, request, client_address):
        try:
            uid = peer_uid(request)
        except OSError:
            return False
        name = self.directory.name(uid)
        if not name or (self.directory.accounts is not None and login_name(uid) != name):
            return False
        with self.guard:
            # The client may already have received a reply while its server thread
            # is still cleaning up. Allow one successor, keeping per-uid ordering.
            queue = self.pending.setdefault(uid, {})
            if len(queue) >= 2:
                return False
            ready = threading.Event()
            if not queue:
                ready.set()
            queue[request] = ready
            return True

    def process_request_thread(self, request, client_address):
        uid = peer_uid(request)
        with self.guard:
            ready = self.pending[uid][request]
        try:
            if ready.wait(TIMEOUT):
                super().process_request_thread(request, client_address)
            else:
                self.shutdown_request(request)
        finally:
            with self.guard:
                queue = self.pending[uid]
                del queue[request]
                if queue:
                    next(iter(queue.values())).set()
                else:
                    del self.pending[uid]

    def service_actions(self):
        self.directory.expire()

    def server_close(self):
        super().server_close()
        if hasattr(self, "identity"):
            target = Path(self.server_address)
            try:
                if os.path.samestat(self.identity, target.lstat()):
                    target.unlink()
            except FileNotFoundError:
                pass


def main():
    parser = argparse.ArgumentParser(description="Agent 小镇 · 本机邻居登记")
    parser.add_argument("--socket", required=True, type=Path)
    access = parser.add_mutually_exclusive_group(required=True)
    access.add_argument("--members", type=Path)
    access.add_argument("--login-users", action="store_true", help="按登录账号自动加入")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--include-root", action="store_true")
    args = parser.parse_args()
    if args.include_root and not args.login_users:
        parser.error("root 需要使用全体登录账号模式")
    accounts = None if args.login_users else load_accounts(args.members.read_bytes())
    if args.check:
        print("共享范围设置有效")
        return
    if os.getuid() == 0 or os.getuid() != os.geteuid():
        parser.error("请用专用普通账号运行登记服务")
    os.umask(0o077)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with TownServer(args.socket, accounts, include_root=args.include_root) as server:
        print("Agent 小镇登记服务已启动", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
