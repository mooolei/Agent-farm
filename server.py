"""Agent Farm on a shared Linux server. Never trust loopback alone."""

import argparse
import errno
import json
import os
import socket
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

if sys.platform == "linux":
    from observe import UID, Observer

WEB = Path(__file__).parent / "web"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/demo.js": ("demo.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/workers.png": ("workers.png", "image/png"),
    "/props.png": ("props.png", "image/png"),
    "/places.png": ("places.png", "image/png"),
    "/map.js": ("map.js", "text/javascript; charset=utf-8"),
    "/sprout.svg": ("sprout.svg", "image/svg+xml"),
}


def client_is_owner(sock):
    """Match the connecting socket (reverse of our accepted 4-tuple), not the server socket."""
    host, port = sock.getpeername()
    local, ours = sock.getsockname()
    if host != "127.0.0.1" or local != "127.0.0.1":
        return False
    for filename, addr in (
        ("/proc/net/tcp", "0100007F"),
        ("/proc/net/tcp6", "0000000000000000FFFF00000100007F"),
    ):
        try:
            with open(filename) as stream:
                for line in stream:
                    row = line.split()
                    if row[1:4] == [f"{addr}:{port:04X}", f"{addr}:{ours:04X}", "01"]:
                        return int(row[7]) == UID
        except (OSError, ValueError, IndexError):
            continue
    return False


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

    def setup(self):
        super().setup()
        self.connection.settimeout(12)
        self.allowed = client_is_owner(self.connection)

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
        if not self.allowed or not origin_ok(self.headers, self.server.server_port):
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

    def monitor(self, observer):
        last = None
        while True:
            start = time.monotonic()
            try:
                state = observer.take()
                self.current = (time.monotonic(), json.dumps(state, ensure_ascii=False).encode())
                summary = (len(state["members"]), state["warnings"])
                if last != summary:
                    print(
                        time.strftime("%F %T"),
                        "members:",
                        summary[0],
                        "warnings:",
                        summary[1],
                        "sample_ms:",
                        round((time.monotonic() - start) * 1000),
                        flush=True,
                    )
                    last = summary
            except Exception:
                traceback.print_exc()
            time.sleep(max(1, 3 - (time.monotonic() - start)))


def main():
    parser = argparse.ArgumentParser(description="Agent 农场 · 本机只读面板")
    parser.add_argument("--port", type=int, default=8765, help="本机端口，默认 8765")
    parser.add_argument("--show-names", action="store_true", help="显示项目名、会话标题和任务名")
    args = parser.parse_args()
    if sys.platform != "linux" or sys.version_info < (3, 11):
        parser.error("本机采集需要 Linux 和 Python 3.11+。离线试玩请直接打开 web/index.html。")
    if not 0 <= args.port <= 65535:
        parser.error("Invalid port")
    os.umask(0o077)
    with Farm(("127.0.0.1", args.port), Handler) as server:
        observer = Observer(show_names=args.show_names)
        print(f"Agent 农场  http://127.0.0.1:{server.server_port}/", flush=True)
        threading.Thread(target=server.monitor, args=(observer,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    try:
        main()
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE:
            sys.exit("端口已占用。请用 --port 指定其他端口，或用 --port 0 自动选择。")
        sys.exit(f"农场启动失败，{exc}")
