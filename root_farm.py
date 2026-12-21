"""Optional UID 0 farm. A constrained reader pushes snapshots to an unprivileged web worker."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import signal
import socket
import stat
import threading
import time

from town import TownClient, logged_in, peer_uid

STATE = Path("/var/lib/agent-farm/0")
FEED = Path("/run/agent-town-root-view.sock")
REGISTRY = Path("/run/agent-town/town.sock")
GATEWAY = Path("/run/agent-town-gateway/http.sock")
MAX_SNAPSHOT = 16 * 1024 * 1024


def limited_reader():
    if os.getuid() != 0 or os.geteuid() != 0:
        return False
    status = dict(
        line.split(":", 1)
        for line in Path("/proc/self/status").read_text().splitlines()
        if ":" in line
    )
    return status.get("NoNewPrivs", "").strip() == "1" and all(
        int(status.get(key, "-1"), 16) == 0 for key in ("CapEff", "CapPrm", "CapBnd")
    )


def root_session(path):
    """Only a root login or its user manager, never system.slice or a foreign sudo session."""
    try:
        if (path / "loginuid").read_text().strip() not in ("0", "4294967295"):
            return False
        for entry in (path / "cgroup").read_text().splitlines():
            group = entry.split(":", 2)[-1]
            if group.startswith("/user.slice/user-0.slice/"):
                return True
    except OSError:
        pass
    return False


def writer_locks(pids, folder):
    """With no ptrace capabilities, /proc/<pid>/fd can be unreadable even for UID 0."""
    if not pids:
        return set()
    result = set()
    try:
        devices = set()
        with Path("/proc/locks").open() as stream:
            for line in stream:
                row = line.split()
                if len(row) >= 6 and row[4] in pids:
                    major, minor, inode = row[5].split(":")
                    devices.add((os.makedev(int(major, 16), int(minor, 16)), int(inode)))
        if not devices or folder.resolve(strict=True) != folder or folder.stat().st_uid != 0:
            return result
        for path in folder.glob("*.lock"):
            info = path.lstat()
            if (
                info.st_uid == 0
                and stat.S_ISREG(info.st_mode)
                and (info.st_dev, info.st_ino) in devices
            ):
                result.add(path.stem)
    except (OSError, ValueError, RuntimeError):
        pass
    return result


def publish(state):
    info = FEED.lstat()
    if not stat.S_ISSOCK(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) != 0o600:
        raise PermissionError("unsafe view socket")
    data = json.dumps(state, ensure_ascii=False).encode()
    if len(data) > MAX_SNAPSHOT:
        raise ValueError("snapshot too large")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as out:
        out.settimeout(2)
        out.connect(str(FEED))
        out.sendall(data)


def read_snapshot(conn):
    if peer_uid(conn) != 0:
        raise PermissionError("invalid sender")
    conn.settimeout(2)
    with conn.makefile("rb") as stream:
        raw = stream.read(MAX_SNAPSHOT + 1)
    if not raw or len(raw) > MAX_SNAPSHOT:
        raise ValueError("invalid snapshot size")
    value = json.loads(raw)
    if (
        not isinstance(value, dict)
        or value.get("user") != "root"
        or abs(time.time() - value["ts"]) >= 15
    ):
        raise ValueError("unexpected snapshot")
    return raw


def reader(stop):
    if not limited_reader():
        raise PermissionError("use the restricted systemd reader")
    if STATE.resolve(strict=True) != STATE or STATE.stat().st_uid or STATE.stat().st_mode & 0o077:
        raise PermissionError("unsafe state directory")
    flags = os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(STATE / "farm.lock", flags, 0o600), "wb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        from observe import Observer

        observer = Observer(show_names=False, state_dir=STATE)
        town = TownClient(REGISTRY, STATE)
        sleeping = False
        reported = False

        def retract():
            nonlocal reported
            if reported:
                try:
                    publish({"user": "root", "ts": int(time.time()), "withdrawn": True})
                except (OSError, ValueError):
                    pass
                reported = False

        try:
            while not stop.is_set():
                started = time.monotonic()
                connected = logged_in()
                if connected is None or (sleeping and not connected):
                    town.withdraw()
                    retract()
                    stop.wait(3)
                    continue
                try:
                    state = observer.take()
                    state["user"] = "root"
                    state["town"] = town.update(state["members"], connected)
                    sleeping = not connected and not town.presence.present
                    if not sleeping:
                        publish(state)
                        reported = True
                    else:
                        retract()
                except (OSError, ValueError, RuntimeError) as exc:
                    print("Reader unavailable", type(exc).__name__, flush=True)
                stop.wait(max(1, 3 - (time.monotonic() - started)))
        finally:
            retract()
            town.withdraw()
            observer.journal.save()


def handler_type():
    import gateway
    from server import Handler

    class RootHandler(Handler):
        def owner_matches(self):
            return gateway.client_uid(self.connection) == 0

    return RootHandler


def view(stop, game=None, camera=None, weather_file=None):
    from contextlib import ExitStack
    from weather import current
    from gateway import is_root_viewer

    if not is_root_viewer(os.getuid()) or os.getuid() != os.geteuid():
        raise PermissionError("use the dedicated unprivileged viewer")
    if os.environ.get("LISTEN_PID") != str(os.getpid()) or os.environ.get("LISTEN_FDS") != "1":
        raise RuntimeError("expected one systemd socket")
    from server import Farm, capture

    with (
        ExitStack() as stack,
        socket.socket(fileno=3) as inbox,
        Farm(("127.0.0.1", 0), handler_type(), bind_and_activate=False) as farm,
    ):
        if inbox.family != socket.AF_UNIX or inbox.getsockname() != str(FEED):
            raise RuntimeError("unexpected listener")
        inbox.settimeout(1)
        if camera:
            import reels

            farm.reels = reels.start(camera)
            if farm.reels:
                stack.callback(farm.reels.close)
        if game:
            from game_link import Link

            farm.game = Link(game)
            stack.callback(farm.game.close)
        visits = threading.Thread(target=farm.receive_visits, args=(GATEWAY, stop), daemon=True)
        visits.start()
        while not stop.is_set():
            if not visits.is_alive():
                raise RuntimeError("gateway connection stopped")
            try:
                conn, _ = inbox.accept()
            except socket.timeout:
                continue
            with conn:
                try:
                    state = json.loads(read_snapshot(conn))
                    if state.get("withdrawn"):
                        farm.current = None
                        if farm.game:
                            farm.game.withdraw()
                        continue
                    state["weather"] = current(weather_file)
                    capture(farm, state)
                except (KeyError, OSError, TypeError, ValueError, RecursionError):
                    farm.current = None


def main():
    parser = argparse.ArgumentParser()
    role = parser.add_mutually_exclusive_group(required=True)
    role.add_argument("--view", action="store_true")
    role.add_argument("--reader", action="store_true")
    parser.add_argument("--game", type=Path)
    parser.add_argument("--camera", type=Path)
    parser.add_argument("--weather", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    if args.reader:
        reader(stop)
    else:
        view(stop, args.game, args.camera, args.weather)


if __name__ == "__main__":
    main()
