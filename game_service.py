"""Shared, unprivileged game process. No HTTP, farm file access or login hooks."""

import argparse
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import ctypes
from functools import partial
import hashlib
import os
from pathlib import Path
import pwd
import signal
import socket
import socketserver
import stat
import threading
import time

from gateway import is_root_viewer
from game_link import PACKET_LIMIT as MAX_PACKET, REPLY_LIMIT as MAX_REPLY, send_reply
from ledger import Ledger, Reject
from town import decode, encode, load_accounts, login_name, peer_uid


def incarnation(name, uid, home):
    """A recycled UID or recreated home gets a new opaque save identity."""
    info = os.stat(home)
    if info.st_uid != uid or not stat.S_ISDIR(info.st_mode):
        raise PermissionError("home identity unavailable")
    # Linux statx birth time survives changes to home directory contents. Filesystems
    # without it still bind the save to account name, uid, home, device and inode.
    buf = ctypes.create_string_buffer(256)
    birth = ""
    libc = ctypes.CDLL(None, use_errno=True)
    if hasattr(libc, "statx") and libc.statx(-100, os.fsencode(home), 0, 0x800, buf) == 0:
        if int.from_bytes(buf.raw[:4], "little") & 0x800:
            birth = buf.raw[80:92].hex()
    return hashlib.sha256(encode([name, uid, home, info.st_dev, info.st_ino, birth])).hexdigest()


def identify(uid, *, accounts=None, include_root=False):
    if is_root_viewer(uid):
        if not include_root or accounts is not None:
            raise PermissionError("root farm disabled")
        return ("root", hashlib.sha256(b"agent-town/root-view").hexdigest())
    name = login_name(uid)
    if not name or name == "root" or (accounts is not None and accounts.get(uid) != name):
        raise PermissionError("not an enrolled farm")
    entry = pwd.getpwuid(uid)
    if entry.pw_name != name or not os.path.isabs(entry.pw_dir):
        raise PermissionError("login identity changed")
    return name, incarnation(name, uid, entry.pw_dir)


class Rate:
    def __init__(self):
        self.lock = threading.Lock()
        self.uses = {}

    def accept(self, uid, now):
        with self.lock:
            if len(self.uses) > 1024:
                self.uses = {key: r for key, r in self.uses.items() if r and r[-1] > now - 10}
            queue = self.uses.setdefault(uid, deque())
            while queue and queue[0] <= now - 10:
                queue.popleft()
            if len(queue) >= 100 or len(queue) >= 25 and queue[-25] > now - 1:
                return False
            queue.append(now)
            return True


class Request(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(1.5)
            uid = peer_uid(self.request)
            packet = self.request.recv(MAX_PACKET + 1)
            if not self.server.rate.accept(uid, self.server.monotonic()):
                raise Reject("操作太快，歇一会儿")
            name, owner = self.server.identify(uid)
            data = decode(packet, MAX_PACKET)
            if type(data) is dict and data.get("op") == "presence":
                reply = self.server.ledger.social.pulse(owner, name, data)
            else:
                reply = self.server.ledger.request(owner, data)
            raw = encode(reply)
            if len(raw) > MAX_REPLY:
                raise ValueError("excessive response")
        except Reject as exc:
            raw = encode({"ok": False, "reason": str(exc)})
        except (ValueError, KeyError, TypeError, RecursionError, OSError, OverflowError):
            raw = encode({"ok": False, "reason": "无效的农场请求"})
        except Exception as exc:
            # Do not log requests, identities or task data.
            print("game unavailable", type(exc).__name__, flush=True)
            return
        try:
            send_reply(self.request, raw)
        except OSError:
            pass


class GameServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    socket_type = socket.SOCK_SEQPACKET
    request_queue_size = 128
    daemon_threads = False
    block_on_close = True

    def __init__(self, path, ledger, identity=identify, monotonic=time.monotonic):
        self.monotonic = monotonic
        self.ledger = ledger
        self.rate = Rate()
        self.identify = identity
        self.slots = threading.BoundedSemaphore(48)
        parent = path.parent.stat()
        if (
            not path.is_absolute()
            or path.parent.resolve(strict=True) != path.parent
            or parent.st_uid != os.getuid()
            or parent.st_mode & 0o022
        ):
            raise PermissionError("dedicated game socket directory required")
        self.pool = ThreadPoolExecutor(max_workers=32, thread_name_prefix="game-request")
        super().__init__(str(path), Request)
        self.identity = path.lstat()
        path.chmod(0o666)

    def verify_request(self, request, client_address):
        # Farm processes tend to refresh together. Backpressure leaves the next
        # burst in the kernel backlog instead of resetting every client the moment
        # the 48th slot fills (32 executing, 16 queued). Bound the wait for stalled peers.
        return self.slots.acquire(timeout=0.35)

    def process_request(self, request, client_address):
        # The slot was reserved by verify_request. The executor queue is therefore
        # bounded, and repeated pulses do not create a new thread for every packet.
        try:
            self.pool.submit(self.process_request_thread, request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def server_close(self):
        super().server_close()
        self.pool.shutdown(wait=True)
        if hasattr(self, "identity"):
            path = Path(self.server_address)
            try:
                if os.path.samestat(self.identity, path.lstat()):
                    path.unlink()
            except FileNotFoundError:
                pass


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--socket", required=True, type=Path)
    cli.add_argument("--db", required=True, type=Path)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--login-users", action="store_true")
    mode.add_argument("--members", type=Path)
    cli.add_argument("--include-root", action="store_true")
    cli.add_argument("--no-neighbors", action="store_true", help="暂时停用邻里互动")
    cli.add_argument("--no-plaza", action="store_true", help="暂时停用公共广场")
    args = cli.parse_args()
    if os.getuid() == 0 or os.geteuid() != os.getuid():
        cli.error("use an unprivileged game account")
    if args.include_root and args.members:
        cli.error("root 需要使用全体登录账号模式")
    accounts = load_accounts(args.members.read_bytes()) if args.members else None
    identity = partial(identify, accounts=accounts, include_root=args.include_root)
    os.umask(0o077)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    ledger = Ledger(args.db, neighbors=not args.no_neighbors, square=not args.no_plaza)
    try:
        with GameServer(args.socket, ledger, identity) as service:
            print("Game service ready", flush=True)
            try:
                service.serve_forever()
            except KeyboardInterrupt:
                pass
    finally:
        ledger.close()


if __name__ == "__main__":
    main()
