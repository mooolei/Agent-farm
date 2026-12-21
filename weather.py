"""One optional host weather station. Publish only coarse, short-lived conditions."""

import argparse
import json
import math
import os
from pathlib import Path
import signal
import stat
import subprocess
import tempfile
import threading
import time

BULLETIN = Path("/run/agent-weather/sky.json")
LIFETIME = 45
LIMITS = {"cpu": (0.68, 0.53), "gpu": (0.75, 0.58), "ram": (0.82, 0.74), "disk": (0.94, 0.91)}
VALID = {
    "cpu": ("calm", "wind", "unknown"),
    "gpu": ("calm", "bright", "unknown"),
    "ram": ("calm", "cloud", "rain", "unknown"),
    "disk": ("calm", "low", "unknown"),
}


class Forecast:
    """Smooth adjacent samples, with separate thresholds for rising and falling."""

    def __init__(self):
        self.levels = {}
        self.flags = {}
        self.last = 0

    def update(self, now, **samples):
        if not 0 < now - self.last <= LIFETIME:
            self.levels.clear()
            self.flags.clear()
        self.last = now
        result = {"ts": int(now)}
        for key, (high, low) in LIMITS.items():
            value = samples.get(key)
            if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1:
                self.levels.pop(key, None)
                self.flags.pop(key, None)
                result[key] = "unknown"
                continue
            level = self.levels[key] = value * 0.45 + self.levels.get(key, value) * 0.55
            old = self.flags.get(key, "calm")
            flag = VALID[key][1] if level >= (high if old == "calm" else low) else "calm"
            if key == "ram" and level >= (0.88 if old == "rain" else 0.93):
                flag = "rain"
            self.flags[key] = result[key] = flag
        return result


def gpu_pressure():
    # Aggregate utilization only. Do not enumerate processes or use open-device counts.
    lines = subprocess.check_output(
        ["/usr/bin/nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
        text=True,
        timeout=2,
        stderr=subprocess.DEVNULL,
        env={"LC_ALL": "C"},
    ).splitlines()
    values = [int(line.strip()) for line in lines]
    if not values or not all(0 <= v <= 100 for v in values):
        return None
    return max(values) / 100


def cpu_time():
    with Path("/proc/stat").open() as src:
        row = [int(x) for x in src.readline().split()[1:9]]
    return sum(row), row[3] + row[4]


def memory_pressure():
    rows = {
        k: int(v.split()[0])
        for line in Path("/proc/meminfo").read_text().splitlines()
        for k, v in [line.split(":", 1)]
        if k in ("MemTotal", "MemAvailable")
    }
    return 1 - rows["MemAvailable"] / rows["MemTotal"]


def disk_pressure(mount):
    # Fail closed if the chosen mount disappeared; never inspect any directory contents.
    if not mount.is_absolute() or mount.resolve(strict=True) != mount or not mount.is_mount():
        return None
    space = os.statvfs(mount)
    return 1 - space.f_bavail / space.f_blocks


class Station:
    def __init__(self, mount, gpu=True):
        self.mount, self.gpu = mount, gpu
        self.prev = None
        self.forecast = Forecast()

    def cpu(self):
        previous = self.prev
        self.prev = None
        self.prev = cpu_time()
        if previous:
            delta = self.prev[0] - previous[0]
            if delta > 0:
                return 1 - (self.prev[1] - previous[1]) / delta

    def sample(self):
        samples = {}
        for name, read in (
            ("cpu", self.cpu),
            ("ram", memory_pressure),
            ("disk", lambda: disk_pressure(self.mount)),
            ("gpu", gpu_pressure if self.gpu else lambda: None),
        ):
            try:
                samples[name] = read()
            except (
                OSError,
                LookupError,
                ArithmeticError,
                ValueError,
                RuntimeError,
                subprocess.SubprocessError,
            ):
                samples[name] = None
        return self.forecast.update(time.time(), **samples)


def safe_directory(folder):
    info = folder.stat()
    return (
        folder.is_absolute()
        and folder.resolve(strict=True) == folder
        and not info.st_mode & 0o022
        and info.st_uid == os.getuid()
    )


def publish(path, data):
    if not safe_directory(path.parent):
        raise PermissionError("weather requires a dedicated, owned runtime directory")
    if path.exists() or path.is_symlink():
        info = path.lstat()
        if info.st_uid != os.getuid() or not stat.S_ISREG(info.st_mode):
            raise PermissionError("unexpected destination")
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(data, f)
            f.close()
            tmp.chmod(0o644)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def current(path=BULLETIN, now=None):
    if not path:
        return None
    try:
        folder = path.parent.stat()
        if path.resolve(strict=True) != path or folder.st_mode & 0o022:
            return None
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as src:
            info = os.fstat(src.fileno())
            if (
                folder.st_uid != info.st_uid
                or info.st_mode & 0o022
                or not stat.S_ISREG(info.st_mode)
                or info.st_size > 256
            ):
                return None
            data = json.loads(src.read(257))
        if (
            type(data) is dict
            and set(data) == {*VALID, "ts"}
            and type(data["ts"]) is int
            and 0 <= (time.time() if now is None else now) - data["ts"] < LIFETIME
            and all(data[key] in flags for key, flags in VALID.items())
        ):
            return data
    except (OSError, ValueError, TypeError, RuntimeError):
        pass
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mount", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=BULLETIN)
    parser.add_argument("--no-gpu", action="store_true")
    args = parser.parse_args()
    if os.getuid() == 0 or os.getuid() != os.geteuid():
        parser.error("use an unprivileged account")
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    station = Station(args.mount, not args.no_gpu)
    while not stop.is_set():
        publish(args.out, station.sample())
        stop.wait(12)


if __name__ == "__main__":
    main()
