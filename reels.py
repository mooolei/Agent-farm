"""Seven local days of anonymous five-minute farm frames. No screen or event logs."""

from collections import deque
from datetime import date, timedelta
import json
import os
from pathlib import Path
import queue
import re
import secrets
import stat
import struct
import threading
import time
import zlib

from ledger import Reject, day_at, require
from town import encode

EPOCH = date(1970, 1, 1)
DAYS, SLOTS, RECORD = 7, 288, 2048
LIMIT = SLOTS * RECORD
MAX_ACTORS = 48
FILE = re.compile(r"day-(\d{4}-\d{2}-\d{2})\.af3")
STATES = ("work", "wait", "idle", "job")
STYLES = ("", "bow", "hat", "crown", "winter")
HOMES = ("", "loft", "glass")
PETS = ("", "pup", "kitty", "chick")
DECOR = ("", "lamp", "flower", "bench", "arch")
ANCHORS = ("bridge", "orchard", "mill", "grove")
CROPS = ("carrot", "tomato", "sun")
STAGES = ("seed", "sprout", "green", "ripe")
FLAGS = "record.json"


def dayname(n):
    return (EPOCH + timedelta(days=n)).isoformat()


def valid_list(obj, *bounds):
    return (
        isinstance(obj, list)
        and len(obj) == len(bounds)
        and all(type(value) is int and 0 <= value <= bound for value, bound in zip(obj, bounds))
    )


def safe(frame):
    if type(frame) is not dict or set(frame) != {"sky", "counts", "actors", "jobs", "home", "beds"}:
        return False
    actors = frame["actors"]
    return (
        type(frame["sky"]) is int
        and 0 <= frame["sky"] <= 6
        and valid_list(frame["counts"], *[99999] * 4)
        and valid_list(frame["jobs"], *[99999] * 4)
        and valid_list(frame["home"], 2, 3, 4, 4, 4, 4)
        and valid_list(frame["beds"], 12, 12, 12)
        and type(actors) is list
        and len(actors) <= MAX_ACTORS
        and all(valid_list(a, 4095, 15, 2, 3, 4) and a[0] > 0 for a in actors)
        and len({a[0] for a in actors}) == len(actors)
    )


def sky(weather):
    if not weather:
        return 0
    for code, key, flag in (
        (6, "disk", "low"),
        (4, "ram", "rain"),
        (3, "ram", "cloud"),
        (5, "gpu", "bright"),
        (2, "cpu", "wind"),
    ):
        if weather.get(key) == flag:
            return code
    return int(all(weather.get(k) == "calm" for k in ("cpu", "ram", "disk")))


def sprite(m):
    try:
        n = (int(m["name"].rsplit("-", 1)[-1]) - 1) % 40
    except (ValueError, TypeError, AttributeError, KeyError):
        n = 0
    if m["state"] == "idle":
        return 10 + (n + (m.get("kind") == "Claude")) % 2
    if m.get("parent"):
        return (3, 8, 14, 7, 4, 2, 6, 5, 9, 15)[n % 10]
    if m.get("kind") == "Claude":
        return (1, 4, 6, 5, 9)[n % 5]
    if m.get("kind") == "Gemini":
        return 2
    return (0, 7, 8, 15, 9, 0, 14, 2)[n % 8]


def appearance(s):
    # This reply goes only to the local collector for the *same* identity.
    from ledger import describe

    deco = {v: k for k, v in s["decor"].items()}
    beds = []
    for raw in s["slots"]:
        slot = describe(s, raw)
        beds.append(1 + 4 * CROPS.index(slot["crop"]) + STAGES.index(slot["stage"]) if slot else 0)
    return dict(
        home=[
            HOMES.index(s["home"]),
            PETS.index(s["pet"]),
            *(DECOR.index(deco.get(a, "")) for a in ANCHORS),
        ],
        beds=beds,
        wear={key: STYLES.index(v) for key, v in s["outfits"].items() if v in STYLES},
    )


class Cast:
    """Session and project keys never leave this in-memory numbering table."""

    def __init__(self):
        self.day = None
        self.numbers = {}
        self.plots = {}

    def project(self, state, look):
        stamp = int(state["ts"])
        today = day_at(stamp)
        if self.day != today:
            self.day = today
            self.numbers.clear()
            self.plots.clear()
        actors = [[], [], []]
        counts = [0] * 4
        jobs = [0] * 4
        for m in state["members"]:
            if m.get("state") not in STATES:
                continue
            which = STATES.index(m["state"])
            counts[which] = min(99999, counts[which] + 1)
            project = m.get("project", "")
            plot = self.plots.get(project)
            if plot is None:
                plot = len(self.plots) % 4
                if len(self.plots) < 1024:
                    self.plots[project] = plot
            if which == 3:
                jobs[plot] = min(99999, jobs[plot] + 1)
                continue
            if len(actors[which]) >= MAX_ACTORS:
                continue
            key = m["id"]
            if key not in self.numbers:
                if len(self.numbers) >= 4095:
                    continue
                self.numbers[key] = len(self.numbers) + 1
            outfit = look.get("wear", {}).get(m.get("friend"), 0)
            actors[which].append([self.numbers[key], sprite(m), which, plot, outfit])
        frame = dict(
            sky=sky(state.get("weather")),
            counts=counts,
            jobs=jobs,
            actors=(actors[1] + actors[0] + actors[2])[:MAX_ACTORS],
            home=look.get("home", [0] * 6),
            beds=look.get("beds", [0] * 3),
        )
        if not safe(frame):
            raise ValueError("invalid anonymous summary")
        return frame


def pack(frame):
    if not safe(frame):
        raise ValueError("invalid anonymous summary")
    payload = encode(frame)
    if len(payload) > RECORD - 8:
        raise ValueError("frame too large")
    return (struct.pack("<II", len(payload), zlib.crc32(payload)) + payload).ljust(RECORD, b"\0")


def unpack(raw):
    if len(raw) != RECORD:
        return None
    length, crc = struct.unpack_from("<II", raw)
    if not 0 < length <= RECORD - 8:
        return None
    data = raw[8 : 8 + length]
    if zlib.crc32(data) != crc:
        return None
    try:
        frame = json.loads(data)
    except (ValueError, RecursionError, OverflowError):
        return None
    return frame if safe(frame) else None


def owned(info, limit):
    if (
        info.st_uid != os.getuid()
        or not stat.S_ISREG(info.st_mode)
        or info.st_nlink != 1
        or info.st_mode & 0o077
        or info.st_size > limit
    ):
        raise PermissionError("unexpected reel file")


def secure_dir(path):
    info = path.lstat()
    if (
        not path.is_absolute()
        or path.resolve(strict=True) != path
        or info.st_uid != os.getuid()
        or not stat.S_ISDIR(info.st_mode)
        or info.st_mode & 0o077
    ):
        raise PermissionError("reels need a private state directory")


class Recorder:
    """Fixed-size CRC-protected slots. A torn frame becomes a gap, never the previous scene."""

    def __init__(self, base, clock=time.time, *, identity=None):
        self.clock = clock
        self.key = secrets.token_hex(24)
        base = Path(base)
        secure_dir(base)
        if identity is not None and not re.fullmatch("[a-f0-9]{64}", identity):
            raise ValueError("invalid camera identity")
        root = base / ("reels-" + identity if identity else "reels")
        root.mkdir(mode=0o700, exist_ok=True)
        secure_dir(root)
        self.dir = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        self.lock = threading.RLock()
        self.requests = deque()
        self.pending = queue.Queue(4)
        self.cast = Cast()
        self.last = None
        self.swept = None
        self.error = False
        self.closed = threading.Event()
        try:
            self.on, self.revision = self.load()
            self.cleanup(day_at(int(clock())))
        except BaseException:
            os.close(self.dir)
            raise
        self.worker = threading.Thread(target=self.run, daemon=True, name="farm-camera")
        self.worker.start()

    def close(self):
        if not self.closed.is_set():
            try:
                self.pending.put_nowait(None)
            except queue.Full:
                pass
            self.closed.set()
        self.worker.join(3)
        if not self.worker.is_alive():
            with self.lock:
                if self.dir != -1:
                    os.close(self.dir)
                    self.dir = -1

    def limit(self):
        with self.lock:
            t = time.monotonic()
            while self.requests and self.requests[0] <= t - 10:
                self.requests.popleft()
            if len(self.requests) >= 30:
                raise Reject("操作太快，请稍等")
            self.requests.append(t)

    def file(self, name, flags, limit):
        fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=self.dir)
        try:
            owned(os.fstat(fd), limit)
        except BaseException:
            os.close(fd)
            raise
        return fd

    def load(self):
        try:
            fd = self.file(FLAGS, os.O_RDONLY, 256)
        except FileNotFoundError:
            return True, 0
        with os.fdopen(fd, "rb") as reader:
            data = json.loads(reader.read(257))
        if (
            type(data) is not dict
            or type(data.get("on")) is not bool
            or type(data.get("revision")) is not int
        ):
            raise ValueError("invalid camera setting")
        return data["on"], data["revision"]

    def toggle(self, q):
        require(
            type(q) is dict
            and set(q) == {"op", "on", "revision"}
            and q["op"] == "record"
            and type(q["on"]) is bool
            and type(q["revision"]) is int
            and q["revision"] >= 0
        )
        if q["on"] == self.on:
            require(q["revision"] in (self.revision, self.revision - 1), "设置已变化，请刷新")
            return
        require(q["revision"] == self.revision, "设置已变化，请刷新")
        temp = "record-" + secrets.token_hex(12) + ".tmp"
        fd = self.file(temp, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 256)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(encode(dict(on=q["on"], revision=self.revision + 1)))
                f.flush()
                os.fsync(f.fileno())
            try:
                owned(os.stat(FLAGS, dir_fd=self.dir, follow_symlinks=False), 256)
            except FileNotFoundError:
                pass
            os.replace(temp, FLAGS, src_dir_fd=self.dir, dst_dir_fd=self.dir)
        except BaseException:
            os.unlink(temp, dir_fd=self.dir)
            raise
        self.revision += 1
        self.on = q["on"]
        self.last = None
        self.cast = Cast()

    def cleanup(self, today):
        if self.swept == today:
            return
        earliest = dayname(today - DAYS + 1)
        self.horizon = today
        for name in os.listdir(self.dir):
            match = FILE.fullmatch(name)
            if not match:
                continue
            recorded = date.fromisoformat(match[1])
            self.horizon = max(self.horizon, (recorded - EPOCH).days)
            info = os.stat(name, dir_fd=self.dir, follow_symlinks=False)
            owned(info, LIMIT)
            if match[1] < earliest:
                os.unlink(name, dir_fd=self.dir)
        self.swept = today

    def browser(self, q, day=""):
        with self.lock:
            require(not self.closed.is_set())
            today = day_at(int(self.clock()))
            self.cleanup(today)
            days = [dayname(today - i) for i in range(DAYS)]
            require(day in days or not day, "只能查看最近七天")
            require(type(q) is dict)
            if q.get("op") != "view":
                self.toggle(q)
            else:
                require(set(q) == {"op"})
            day = day or days[0]
            name = f"day-{day}.af3"
            frames = {}
            try:
                fd = self.file(name, os.O_RDONLY, LIMIT)
            except FileNotFoundError:
                pass
            else:
                with os.fdopen(fd, "rb") as f:
                    raw = f.read(LIMIT)
                for slot in range(len(raw) // RECORD):
                    frame = unpack(raw[slot * RECORD : (slot + 1) * RECORD])
                    if frame is not None:
                        frames[slot] = frame
            return dict(
                ok=True,
                on=self.on,
                revision=self.revision,
                days=days,
                day=day,
                slots=SLOTS,
                frames=frames,
                capacity=DAYS * LIMIT,
                problem=self.error,
            )

    def observe(self, state, look=None):
        # Never queue original snapshots, even transiently. Do not wait for I/O on the sensor.
        revision = self.revision
        if not self.on or state.get("warnings") or self.closed.is_set():
            return
        try:
            stamp = int(state["ts"])
            frame = self.cast.project(state, look or {})
            self.pending.put_nowait((stamp, revision, frame))
        except Exception:
            self.error = True

    def write(self, stamp, revision, frame):
        day = day_at(stamp)
        slot = (stamp + 28800) % 86400 // 300
        with self.lock:
            now = int(self.clock())
            today = day_at(now)
            if not self.on or revision != self.revision or not -1 <= now - stamp <= 15:
                return
            self.cleanup(today)
            # A backwards server clock must not create an eighth day or replace a future reel.
            if day > today or day <= self.horizon - DAYS or today < self.horizon:
                return
            if self.last and (
                stamp < self.last[0]
                or stamp // 300 == self.last[0] // 300
                and frame == self.last[1]
            ):
                return
            data = pack(frame)
            name = f"day-{dayname(day)}.af3"
            fd = self.file(name, os.O_WRONLY | os.O_CREAT, LIMIT)
            try:
                if os.pwrite(fd, data, slot * RECORD) != RECORD:
                    raise OSError("short frame")
            finally:
                os.close(fd)
            self.last = (stamp, frame)
            self.error = False

    def run(self):
        while not self.closed.is_set() or not self.pending.empty():
            try:
                job = self.pending.get(timeout=0.5)
            except queue.Empty:
                if self.swept != day_at(int(self.clock())):
                    try:
                        with self.lock:
                            self.cleanup(day_at(int(self.clock())))
                    except Exception:
                        self.error = True
                continue
            try:
                if job is None:
                    break
                self.write(*job)
            except Exception:
                self.error = True
            finally:
                self.pending.task_done()


def start(base, *, personal=False):
    try:
        if not personal:
            # The dedicated root view has a stable logical owner and a dynamic service UID.
            return Recorder(base)
        from game_service import incarnation
        import pwd

        account = pwd.getpwuid(os.getuid())
        identity = incarnation(account.pw_name, account.pw_uid, account.pw_dir)
        return Recorder(base, identity=identity)
    except Exception:
        # An inaccessible/invalid recording directory cannot break monitoring or gameplay.
        print("Personal farm camera unavailable", flush=True)
        return None
