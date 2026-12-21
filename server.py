"""Agent Farm on a shared Linux server. Never trust loopback alone."""

import argparse
from contextlib import ExitStack
import errno
import hmac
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

VERSION = "3.0.0"
WEB = Path(__file__).parent / "web"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/sprout.svg": ("sprout.svg", "image/svg+xml"),
}
for suffix, mime, sources in (
    (
        "js",
        "text/javascript; charset=utf-8",
        "demo app map town life garden post plaza film cinema gif",
    ),
    ("css", "text/css; charset=utf-8", "style town life garden post plaza cinema"),
    ("png", "image/png", "workers props places breeze garden winter post plaza"),
):
    for stem in sources.split():
        name = stem + "." + suffix
        ASSETS["/" + name] = (name, mime)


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

    def reply(self, status, data, mime="text/plain; charset=utf-8", *, snapshot=False):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header(
            "Cache-Control", "private, max-age=3600" if mime == "image/png" else "no-store"
        )
        self.send_header("Content-Length", str(len(data)))
        if self.close_connection:
            self.send_header("Connection", "close")
        # Deliver credentials with the matching snapshot only, never to a script, demo,
        # address bar navigation or a request from an unrelated site.
        if (
            snapshot
            and self.headers.get("Sec-Fetch-Site") == "same-origin"
            and self.headers.get("X-Farm-UI") == "1"
        ):
            self.send_header("X-Farm-Version", VERSION)
            if self.server.game:
                self.send_header("X-Farm-Key", self.server.game.key)
            if self.server.reels:
                self.send_header("X-Reel-Key", self.server.reels.key)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; worker-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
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
        try:
            path = urlsplit(self.path).path
        except ValueError:
            return self.reply(400, b"Invalid path")
        if path == "/api/game":
            return self.game_request(False)
        if path == "/api/reels" or path.startswith("/api/reels/"):
            return self.game_request(False, True)
        if path == "/api/snapshot":
            item = self.server.current
            if item and time.monotonic() - item[0] < 15:
                return self.reply(200, item[1], "application/json; charset=utf-8", snapshot=True)
            return self.reply(503, b"Sensor unavailable")
        if path not in ASSETS:
            return self.reply(404, b"Not found")
        name, mime = ASSETS[path]
        return self.reply(200, (WEB / name).read_bytes(), mime)

    def do_POST(self):
        if self.path == "/api/reels":
            return self.game_request(True, True)
        if self.path != "/api/game":
            self.close_connection = True
            return self.reply(501, b"Unsupported method")
        return self.game_request(True)

    def game_request(self, write, reels=False):
        from town import decode, encode

        h = self.headers
        link = self.server.reels if reels else self.server.game
        endpoint = "/api/reels" if reels else "/api/game"
        day = self.path[len(endpoint) + 1 :] if reels and not write else ""
        self.close_connection = write or self.close_connection
        host = h.get("Host", "")
        key = h.get("X-Farm-Key", "")
        required = ["Host", "X-Farm-Key", "Sec-Fetch-Site"]
        if write:
            required.extend(("Origin", "Content-Length", "Content-Type"))
        if (
            not self.allowed
            or not link
            or not origin_ok(h, self.connection.getsockname()[1])
            or any(len(h.get_all(name, [])) != 1 for name in required)
            or h.get("Sec-Fetch-Site") != "same-origin"
            or "Transfer-Encoding" in h
            or self.path != endpoint + ("/" + day if day else "")
            or (day and len(day) != 10)
            or not key.isascii()
            or not hmac.compare_digest(key, link.key)
            or (
                write
                and (
                    h.get("Origin") != "http://" + host
                    or h.get("Content-Type") != "application/json"
                )
            )
        ):
            self.close_connection = True
            return self.reply(403, b"Forbidden")
        if not self.server.current or time.monotonic() - self.server.current[0] >= 15:
            return self.reply(503, b"Sensor unavailable")
        from ledger import Reject

        try:
            link.limit()
        except Reject:
            return self.reply(429, b"Slow down")
        try:
            command = {"op": "view"}
            if write:
                length = h["Content-Length"]
                if not length.isascii() or not length.isdecimal() or not 1 <= int(length) <= 16384:
                    return self.reply(400, b"Bad length")
                command = decode(self.rfile.read(int(length)), 16384)
                if type(command) is not dict or command.get("op") == "view":
                    return self.reply(400, b"Bad action")
            result = link.browser(command, day) if reels else link.browser(command)
            return self.reply(
                200 if result["ok"] else 409, encode(result), "application/json; charset=utf-8"
            )
        except Reject as exc:
            return self.reply(
                400, encode({"ok": False, "reason": str(exc)}), "application/json; charset=utf-8"
            )
        except (ValueError, TypeError, RecursionError, KeyError, OverflowError):
            return self.reply(400, b"Invalid input")
        except (OSError, RuntimeError):
            return self.reply(503, b"Game unavailable")


def capture(farm, state):
    """Settle locally before projecting the public browser response."""
    if game := getattr(farm, "game", None):
        game.observe(state)
    for member in state["members"]:
        member.pop("round", None)
        member.pop("confirmed", None)
    if camera := getattr(farm, "reels", None):
        camera.observe(state, game.appearance(state["ts"]) if game else None)
    farm.current = (time.monotonic(), json.dumps(state, ensure_ascii=False).encode())


class Farm(ThreadingHTTPServer):
    current = None
    weather_file = None
    weather = None
    game = None
    reels = None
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

    def forecast(self, stop):
        from weather import Station

        station = Station(Path("/"))
        while not stop.is_set():
            self.weather = station.sample()
            stop.wait(12)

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
                    if getattr(self, "game", None):
                        self.game.withdraw()
                    stop.wait(3)
                    continue
                if getattr(self, "weather_file", None):
                    from weather import current

                    state["weather"] = current(self.weather_file)
                else:
                    state["weather"] = getattr(self, "weather", None)
                capture(self, state)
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


def start_game(stack, path, town, state):
    from game_link import Link, LocalLink

    if path:
        link = Link(path, town.stop_file)
    else:
        from game_service import incarnation
        from ledger import Ledger

        account = pwd.getpwuid(UID)
        owner = incarnation(account.pw_name, UID, account.pw_dir)
        ledger = Ledger(state / "farm.sqlite", neighbors=False)
        stack.callback(ledger.close)
        link = LocalLink(ledger, owner)
    stack.callback(link.close)
    return link


def run(args, state):
    shared_only = args.gateway is not None and args.port is None
    port = 8765 if args.port is None else args.port
    with ExitStack() as stack:
        server = stack.enter_context(
            Farm(("127.0.0.1", port), Handler, bind_and_activate=not shared_only)
        )
        observer = Observer(show_names=args.show_names, state_dir=state)
        town = TownClient(args.town_socket, state)
        stop = threading.Event()
        if not args.no_game:
            try:
                server.game = start_game(stack, args.game, town, state)
            except Exception as exc:
                print("经营暂时不可用，请检查存档目录与权限。", type(exc).__name__, flush=True)
        if not args.no_reels:
            import reels

            server.reels = reels.start(state, personal=True)
            if server.reels:
                stack.callback(server.reels.close)
        if args.weather:
            server.weather_file = args.weather
        elif not args.no_weather:
            forecast = threading.Thread(target=server.forecast, args=(stop,), daemon=True)
            forecast.start()
            stack.callback(forecast.join, 3)
        stack.callback(stop.set)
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
    parser.add_argument("--no-reels", action="store_true", help="不启用匿名延时摄影")
    game = parser.add_mutually_exclusive_group()
    game.add_argument("--no-game", action="store_true", help="关闭经营与广场")
    game.add_argument("--game", type=Path, help="使用小镇经营服务套接字")
    weather = parser.add_mutually_exclusive_group()
    weather.add_argument("--no-weather", action="store_true", help="关闭天气采样")
    weather.add_argument("--weather", type=Path, help="读取小镇气象台文件")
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
    if (args.managed or args.gateway or args.game) and not args.town_socket:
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
