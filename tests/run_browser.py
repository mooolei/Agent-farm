"""Run the synthetic browser suites from an extracted ZIP or a checkout."""

import argparse
from contextlib import contextmanager, ExitStack
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
QUICK = ("demo", "town", "solo", "festival")
SANDBOX = ("life", "events", "crowd")
REGULAR = (
    *QUICK,
    "browser",
    "rank",
    "viewport",
    "tools",
    "jobs",
    *SANDBOX,
    "features",
    "garden",
    "neighbors",
    "plaza",
    "atlas",
    "replay",
    "playback",
)
STRESS = ("churn", "ring", "stability")


@contextmanager
def sandbox(output):
    ready = output / "http-port"
    with subprocess.Popen([sys.executable, "-Bu", "tests/sandbox.py", ready], cwd=ROOT) as proc:
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline and proc.poll() is None:
                if ready.exists() and (port := ready.read_text()).isdigit():
                    yield port
                    return
                time.sleep(0.05)
            raise RuntimeError("The isolated sample server did not start")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(5)
                except subprocess.TimeoutExpired:
                    proc.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--all", action="store_true", help="all regular browser tests")
    options.add_argument("--stress", action="store_true", help="concurrency and repeated use")
    parser.add_argument("suites", nargs="*", help=" ".join((*REGULAR, *STRESS)))
    args = parser.parse_args()
    if sys.platform != "linux" or not os.getuid() or os.getuid() != os.geteuid():
        parser.error("Run as an ordinary user on Linux")
    if args.suites and (args.all or args.stress):
        parser.error("Specify a group or individual tests")
    if any(name not in REGULAR + STRESS for name in args.suites):
        parser.error("See --help for available tests")
    tests = REGULAR if args.all else STRESS if args.stress else args.suites or QUICK
    os.umask(0o077)
    output = Path(tempfile.mkdtemp(prefix="farm-browser-", dir=os.environ.get("OUT"))).resolve()
    print("Browser results", output, flush=True)
    with ExitStack() as stack:
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        env.pop("FARM_PORT", None)
        if set(SANDBOX).intersection(tests):
            env["FARM_PORT"] = stack.enter_context(sandbox(output))
        for suite in dict.fromkeys(tests):
            folder = output / suite
            folder.mkdir()
            print("Running", suite, flush=True)
            rc = subprocess.run(
                ["node", f"tests/{suite}.cjs"], cwd=ROOT, env=dict(env, OUT=str(folder))
            ).returncode
            if rc:
                return rc
    return 0


if __name__ == "__main__":
    sys.exit(main())
