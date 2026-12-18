"""The only information allowed between farms is a phase and four counters."""

import ctypes
from contextlib import contextmanager
import json
import os
import pwd
import re
import socket
import stat
import struct
import time
from collections import Counter
from functools import lru_cache
from pathlib import Path

STATES = ("work", "wait", "idle", "job")
WITHDRAW = {"phase": "withdraw"}
LEASE = 18
GRACE = 30
MAX_FARMS = 512
MAX_REQUEST = 256
MAX_REPLY = 196608
TIMEOUT = 0.35


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate field")
    return obj


def decode(data, limit):
    if not data or len(data) > limit:
        raise ValueError("invalid packet length")
    return json.loads(data.decode("utf-8"), object_pairs_hook=_unique)


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()


def valid_alias(name):
    return (
        isinstance(name, str)
        and name == name.strip()
        and re.fullmatch(r"[\w -]{1,12}", name) is not None
    )


def valid_username(name):
    return isinstance(name, str) and re.fullmatch(r"[\w.@-]{1,64}\$?", name) is not None


def login_name(uid):
    """Only use the operating system's name for the authenticated credential."""
    if not 1000 <= uid < 2**32 - 1 or uid == 65534:
        return None
    try:
        account = pwd.getpwuid(uid)
    except (KeyError, OSError, OverflowError):
        return None
    if (
        account.pw_uid != uid
        or not valid_username(account.pw_name)
        or Path(account.pw_shell).name in {"false", "nologin"}
    ):
        return None
    return account.pw_name


def load_accounts(data):
    raw = decode(data, MAX_FARMS * 320)
    if type(raw) is not dict or not 1 <= len(raw) <= MAX_FARMS:
        raise ValueError("invalid account count")
    accounts = {}
    for key, name in raw.items():
        if (
            not key.isascii()
            or not key.isdecimal()
            or str(int(key)) != key
            or not 0 < int(key) < 2**32 - 1
            or not valid_username(name)
            or name in accounts.values()
        ):
            raise ValueError("expected distinct numeric account IDs and unique farm names")
        accounts[int(key)] = name
    return accounts


def valid_report(report):
    return (
        type(report) is dict
        and report.keys() == {"phase", *STATES}
        and report["phase"] in ("online", "hosted")
        and all(type(report[k]) is int and 0 <= report[k] <= 999999 for k in STATES)
    )


def validate_neighbors(items):
    if not isinstance(items, list) or len(items) >= MAX_FARMS:
        raise ValueError("invalid neighbor list")
    seen = set()
    for entry in items:
        if not isinstance(entry, dict) or not (
            valid_alias(entry.get("name")) or valid_username(entry.get("name"))
        ):
            raise ValueError("invalid name")
        name = entry["name"]
        if name in seen or not valid_report({k: v for k, v in entry.items() if k != "name"}):
            raise ValueError("invalid neighbor")
        seen.add(name)
    return items


def peer_uid(sock):
    fmt = "iII"
    raw = sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize(fmt))
    return struct.unpack(fmt, raw)[1]


@contextmanager
def town_connection(path):
    directory = path.parent.stat()
    target = path.lstat()
    if (
        not path.is_absolute()
        or path.resolve() != path
        or not stat.S_ISSOCK(target.st_mode)
        or directory.st_mode & 0o022
        or directory.st_uid != target.st_uid
    ):
        raise PermissionError("unsafe town endpoint")
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as sock:
        sock.settimeout(TIMEOUT)
        sock.connect(str(path))
        if peer_uid(sock) != target.st_uid:
            raise PermissionError("unexpected registry identity")
        yield sock


def exchange(path, report):
    if report != WITHDRAW and not valid_report(report):
        raise ValueError("invalid outgoing report")
    with town_connection(path) as sock:
        sock.sendall(encode(report))
        result = decode(sock.recv(MAX_REPLY + 1), MAX_REPLY)
        return validate_neighbors(result)


@lru_cache(maxsize=1)
def _login_api():
    lib = ctypes.CDLL("libsystemd.so.0")
    read = lib.sd_uid_get_state
    read.argtypes = [ctypes.c_uint, ctypes.POINTER(ctypes.c_char_p)]
    read.restype = ctypes.c_int
    free = ctypes.CDLL(None).free
    free.argtypes = [ctypes.c_void_p]
    free.restype = None
    return read, free


def logged_in():
    """Ask logind about the calling account only. Lingering managers aren't logins."""
    try:
        read, free = _login_api()
        value = ctypes.c_char_p()
        if read(os.getuid(), ctypes.byref(value)) < 0:
            return None
        try:
            if value.value in (b"active", b"online"):
                return True
            if value.value in (b"offline", b"closing", b"lingering"):
                return False
            return None
        finally:
            free(value)
    except (OSError, AttributeError):
        return None


class Presence:
    def __init__(self):
        self.present = False
        self.idle_since = None

    def update(self, connected, members, now):
        numbers = Counter(m.get("state") for m in members)
        if connected is True:
            phase = "online"
            self.idle_since = None
        elif connected is False and (numbers["work"] or numbers["job"]):
            phase = "hosted"
            self.idle_since = None
        elif connected is False and self.present:
            if self.idle_since is None:
                self.idle_since = now
            phase = "hosted" if now - self.idle_since < GRACE else None
        else:
            phase = None
        self.present = phase is not None
        if not phase:
            self.idle_since = None
            return WITHDRAW
        # Explicit projection. Never copy or serialize a member, even partially.
        return {"phase": phase, **{key: numbers[key] for key in STATES}}


class TownClient:
    def __init__(self, path, status, *, local_until_ready=False):
        self.local_until_ready = local_until_ready
        self.path = Path(path) if path else None
        self.stop_file = status / "town-off"
        self.presence = Presence()
        self.withdrawn = False

    def update(self, members, connected):
        if not self.path:
            return {"status": "local", "neighbors": []}
        try:
            self.stop_file.lstat()
            paused = True
        except FileNotFoundError:
            paused = False
        except OSError:
            paused = True
        report = self.presence.update(None if paused else connected, members, time.monotonic())
        if report == WITHDRAW:
            self.withdraw()
            state = "paused" if paused else "unverified" if connected is None else "offline"
            return {"status": state, "neighbors": []}
        self.withdrawn = False
        try:
            items = exchange(self.path, report)
            self.local_until_ready = False
        except (OSError, ValueError, RecursionError, RuntimeError) as exc:
            if self.local_until_ready and isinstance(exc, FileNotFoundError):
                return {"status": "local", "neighbors": []}
            return {"status": "unavailable", "neighbors": []}
        return {"status": "ready", "phase": report["phase"], "neighbors": items}

    def withdraw(self):
        if self.path and not self.withdrawn:
            try:
                exchange(self.path, WITHDRAW)
                self.withdrawn = True
            except (OSError, ValueError, RecursionError, RuntimeError):
                pass  # The lease removes this entry even if the registry is unreachable.


if __name__ == "__main__":
    import argparse
    import sys

    parser = argparse.ArgumentParser()
    parser.add_argument("--check-account", action="store_true", required=True)
    parser.add_argument("--members", type=Path)
    args = parser.parse_args()
    uid = os.getuid()
    name = login_name(uid)
    if not name or uid != os.geteuid():
        sys.exit(1)
    if args.members and load_accounts(args.members.read_bytes()).get(uid) != name:
        sys.exit(1)
