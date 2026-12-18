"""Agent Farm on a shared Linux server. Never trust loopback alone."""

import argparse
import errno
import json
import os
import signal
import socket
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

if sys.platform == "linux":
    import fcntl
    import pwd

    from gateway import client_uid
    from observe import BASE, UID, Observer
    from town import TownClient, logged_in, town_connection

VERSION = "2.0.0"
WEB = Path(__file__).parent / "web"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/demo.js": ("demo.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/workers.png": ("workers.png", "image/png"),
    "/props.png": ("props.png", "image/png"),
    "/places.png": ("places.png", "image/png"),
    "/town.js": ("town.js", "text/javascript; charset=utf-8"),
    "/town.css": ("town.css", "text/css; charset=utf-8"),
    "/map.js": ("map.js", "text/javascript; charset=utf-8"),
    "/sprout.svg": ("sprout.svg", "image/svg+xml"),
}


def client_is_owner(sock):
    return client_uid(sock) == UID


def origin_ok(headers, port):
    host = headers.get("Host", "")
    return (
        host in {f"127.0.0.1:{port}", f"localhost:{port}"}
        and headers.get("Origin", "http://" + host) == "http://" + host
        and (
            headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin")
            or (
                headers.get("Sec-Fetch-Mode") == "navigate"
                and headers.get("Sec-Fetch-Dest") == "document"
            )
        )
        and not any(x in headers for x in ("Forwarded", "X-Forwarded-For", "X-Real-IP"))
    )


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def owner_matches(self):
        return client_is_owner(self.connection)

    def setup(self):
        super().setup()
        self.connection.settimeout(12)
        self.allowed = self.owner_matches()

    def log_message(self, *args):
        pass

    def reply(self, status, data, mime="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header(
            "Cache-Control", "private, max-age=3600" if mime == "image/png" else "no-store"
        )
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.allowed or not origin_ok(self.headers, self.connection.getsockname()[1]):
            self.close_connection = True
            return self.reply(403, "仅限启动农场的本机用户访问。".encode())
        if "Content-Length" in self.headers or "Transfer-Encoding" in self.headers:
            self.close_connection = True
            return self.reply(400, b"")
        path = urlsplit(self.path).path
        if path == "/api/snapshot":
            item = self.server.current
            if item and time.monotonic() - item[0] < 15:
                return self.reply(200, item[1], "application/json; charset=utf-8")
            return self.reply(503, b"Sensor unavailable")
        if path not in ASSETS:
            return self.reply(404, b"Not found")
        name, mime = ASSETS[path]
        return self.reply(200, (WEB / name).read_bytes(), mime)


class Farm(ThreadingHTTPServer):
    current = None
    request_queue_size = 16

    def handle_error(self, request, client_address):
        if not isinstance(sys.exception(), (BrokenPipeError, socket.timeout, ConnectionResetError)):
            traceback.print_exc()

    def receive_visits(self, path, stop):
        """Re-authenticate the actual loopback connection before serving any HTTP."""
        connected = False
        while not stop.is_set():
            try:
                with town_connection(path) as channel:
                    channel.settimeout(1)
                    if not connected:
                        print("Farm connected to shared entrance", flush=True)
                    connected = True
                    while not stop.is_set():
                        try:
                            data, fds, flags, _ = socket.recv_fds(
                                channel, 1, 1, socket.MSG_CMSG_CLOEXEC
                            )
                        except socket.timeout:
                            continue
                        if (
                            data != b"F"
                            or len(fds) != 1
                            or flags & (socket.MSG_CTRUNC | socket.MSG_TRUNC)
                        ):
                            for fd in fds:
                                os.close(fd)
                            break
                        conn = socket.socket(fileno=fds[0])
                        try:
                            if conn.family != socket.AF_INET or conn.type != socket.SOCK_STREAM:
                                conn.close()
                                continue
                            self.process_request(conn, conn.getpeername())
                        except Exception:
                            conn.close()
                            raise
            except (OSError, RuntimeError, ValueError):
                if connected:
                    print("Shared entrance disconnected. Retrying.", flush=True)
                connected = False
            stop.wait(1)

    def monitor(self, observer, town, managed, stop):
        owner = pwd.getpwuid(UID).pw_name if town.path else None
        last = None
        sleeping = False
        while not stop.is_set():
            start = time.monotonic()
            try:
                connected = logged_in() if town.path else None
                if managed and sleeping and connected is False:
                    stop.wait(3)
                    continue
                state = observer.take()
                if owner:
                    state["user"] = owner
                state["town"] = town.update(state["members"], connected)
                sleeping = managed and connected is False and not town.presence.present
                if sleeping:
                    self.current = None
                    stop.wait(3)
                    continue
                self.current = (time.monotonic(), json.dumps(state, ensure_ascii=False).encode())
                summary = (len(state["members"]), state["warnings"], state["town"]["status"])
                if last != summary:
                    print(
                        time.strftime("%F %T"),
                        "members:",
                        summary[0],
                        "warnings:",
                        summary[1],
                        "town:",
                        summary[2],
                        "sample_ms:",
                        round((time.monotonic() - start) * 1000),
                        flush=True,
                    )
                    last = summary
            except Exception:
                traceback.print_exc()
            stop.wait(max(1, 3 - (time.monotonic() - start)))


def state_path(folder):
    folder = folder.expanduser().absolute()
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = folder.stat()
    if folder.resolve() != folder or info.st_uid != UID or info.st_mode & 0o077:
        raise PermissionError("请使用本人独占的状态目录（权限 0700）")
    return folder


def run(args, state):
    shared_only = args.gateway is not None and args.port is None
    port = 8765 if args.port is None else args.port
    with Farm(("127.0.0.1", port), Handler, bind_and_activate=not shared_only) as server:
        observer = Observer(show_names=args.show_names, state_dir=state)
        town = TownClient(args.town_socket, state)
        stop = threading.Event()
        address = "小镇统一入口" if shared_only else f"http://127.0.0.1:{server.server_port}/"
        print("Agent 农场", VERSION, address, flush=True)
        worker = threading.Thread(
            target=server.monitor, args=(observer, town, args.managed, stop), daemon=True
        )
        worker.start()
        visits = None
        if args.gateway:
            visits = threading.Thread(
                target=server.receive_visits, args=(args.gateway, stop), daemon=True
            )
            visits.start()
        try:
            if shared_only:
                while not stop.wait(1):
                    if not visits.is_alive() or not worker.is_alive():
                        raise RuntimeError("farm worker exited")
            else:
                server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            worker.join(5)
            if visits:
                visits.join(2)
            town.withdraw()
            if not worker.is_alive() and observer.journal.saved:
                observer.journal.save()


def main():
    parser = argparse.ArgumentParser(description="Agent 农场 · 只读查看本人的会话")
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--port", type=int, help="本机端口，单人模式默认 8765")
    parser.add_argument(
        "--show-names", action="store_true", help="本人页面显示项目名、会话标题和任务名"
    )
    parser.add_argument("--state-dir", type=Path, help="个人统计目录")
    group = parser.add_argument_group("小镇部署")
    group.add_argument("--town-socket", type=Path, help="连接登记服务，启用共享")
    group.add_argument("--gateway", type=Path, help="从统一入口接收本人连接")
    group.add_argument("--managed", action="store_true", help="退出登录且工作结束后休眠")
    args = parser.parse_args()
    if sys.platform != "linux" or sys.version_info < (3, 11):
        parser.error("本机采集需要 Linux 和 Python 3.11+。离线试玩请直接打开 web/index.html。")
    if not UID or os.geteuid() != UID:
        parser.error("请直接用运行 Agent 的普通账号启动，勿对个人服务使用 sudo")
    if args.port is not None and not 0 <= args.port <= 65535:
        parser.error("端口范围为 0 到 65535")
    if (args.managed or args.gateway) and not args.town_socket:
        parser.error("小镇托管需要 --town-socket")
    os.umask(0o077)
    state = state_path(args.state_dir or BASE)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    flags = os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(state / "farm.lock", flags, 0o600), "wb") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error("此目录已有采集器运行。如需独立实例，请另选 --state-dir")
        run(args, state)


if __name__ == "__main__":
    try:
        main()
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE:
            sys.exit("端口已占用。请用 --port 指定其他端口，或用 --port 0 自动选择。")
        sys.exit(f"农场启动失败，{exc}")
