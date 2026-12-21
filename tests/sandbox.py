"""Isolated browser harness. No Observer, login hooks, production sockets or real data."""

import argparse
import importlib
import json
from pathlib import Path
import signal
import sys
import threading
import time

source = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(source))

server = importlib.import_module("server")

if Path(server.__file__).parent != source:
    raise RuntimeError("unexpected server import")


def scene(now, owner="alice"):
    members = []
    for n in range(100):
        state = "work" if n < 2 else "idle" if n < 11 else "job"
        kind = "计算" if state == "job" else ("Claude" if n % 2 else "Codex")
        action = {"work": "编写代码", "idle": "休息中", "job": "计算中"}[state]
        m = dict(
            id=f"{n + 1:016x}",
            name=f"{kind}-{n + 1:02d}",
            kind=kind,
            state=state,
            action=action,
            start=now - 230,
            last=now - 10,
            project="汽水工坊" if n else "猫爪书屋",
            title="风车的齿轮" if n == 0 else "云朵收集计划" if n < 11 else "garden.py",
            events=[[now - 10, action], [now - 45, "思考中"], [now - 55, "读取文件"]],
            today=dict(work=214, idle=30, done=2, tokens=400),
            source="独立演练 · 合成观测",
            parent=None,
        )
        if state == "job":
            m.update(pid=20000 + n, workers=3)
        members.append(m)
    return dict(
        user=owner,
        offset=28800,
        showNames=True,
        ts=now,
        members=members,
        warnings=[],
        resources=dict(cores=5.2, rss=8.1, gpu=0, io=2.6, processes=117),
        ranks=[dict(id=m["id"], name=m["name"], **m["today"]) for m in members[:11]],
        town={"status": "local", "neighbors": []},
    )


def serve():
    parser = argparse.ArgumentParser()
    parser.add_argument("ready", type=Path)
    args = parser.parse_args()
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    with server.Farm(("127.0.0.1", 0), server.Handler) as farm:
        farm.timeout = 0.25
        first = True
        while not stop.is_set():
            now = int(time.time())
            state = scene(now)
            state["weather"] = dict(ts=now, cpu="calm", gpu="unknown", ram="calm", disk="calm")
            farm.current = time.monotonic(), json.dumps(state, ensure_ascii=False).encode()
            if first:
                args.ready.write_text(str(farm.server_port))
                print(f"Isolated sample at {farm.server_address}", flush=True)
                first = False
            farm.handle_request()


if __name__ == "__main__":
    serve()
