"""Isolated multi-farm fixture. Control through subprocess stdin only."""

import contextlib
import json
import os
import secrets
from pathlib import Path
import sys
import tempfile
import threading
import time
import traceback

from sandbox import scene, server
import game_link
import game_service
import gateway
import reels
from ledger import Ledger
from town import encode

NAMES = ("alice", "bob", "clover", "root")


def launch(stack, fn, *args):
    t = threading.Thread(target=fn, args=args, daemon=True)
    t.start()
    stack.callback(t.join, 3)
    return t


class TestFarm(server.Farm):
    sample = None

    @property
    def current(self):
        if not self.sample:
            return None
        t, s = self.sample
        now = time.monotonic()
        ts = s["ts"] + int(now - t)
        return now, encode(dict(s, ts=ts, weather=dict(s["weather"], ts=ts)))


class World:
    def __init__(self, stack, folder):
        self.now = 1797566400  # synthetic Beijing afternoon
        self.base = Path(folder)
        self.stack = stack
        self.farms = {}
        self.ports = {}
        self.links = {}
        self.shared = set(NAMES)
        self.lease = 0
        self.extras = 0
        self.hosted = set()
        self.receipts = {}
        self.bump = 0
        self.working = {}
        self.stations = {}
        self.start_store()
        for index, name in enumerate(NAMES):

            def identity(uid, label=name):
                if uid != os.getuid():
                    raise PermissionError()
                return label, label + "_virtual"

            sock = self.base / ("s" + str(index))
            uds = stack.enter_context(
                game_service.GameServer(
                    sock, self.store, identity, lambda: self.now + time.monotonic()
                )
            )
            self.stations[name] = uds
            launch(stack, uds.serve_forever, 0.015)
            stack.callback(uds.shutdown)
            link = game_link.Link(sock, self.base / ("town-off-" + name))
            stack.callback(link.close)
            self.links[name] = link
            farm = stack.enter_context(TestFarm(("127.0.0.1", 0), server.Handler))
            self.farms[name] = farm
            farm.game = link
            base = self.base / ("camera-" + name)
            base.mkdir(mode=0o700)
            farm.reels = reels.Recorder(base, lambda: self.now)
            stack.callback(farm.reels.close)
            self.ports[name] = farm.server_port
            self.tick(name, 0)
            launch(stack, farm.serve_forever, 0.02)
            stack.callback(farm.shutdown)
        self.publish()
        # Exercise actual descriptor passing and the second ownership check, at random ports.
        directory = self.base / "gateway"
        entrance = gateway.Gateway(directory, 0)
        stack.callback(entrance.close)
        self.ports["shared"] = entrance.tcp.getsockname()[1]
        stop = threading.Event()
        launch(stack, entrance.serve, stop)
        launch(stack, self.farms["alice"].receive_visits, directory, stop)
        stack.callback(stop.set)
        for _ in range(100):
            if os.getuid() in entrance.routes:
                break
            time.sleep(0.02)
        assert os.getuid() in entrance.routes
        assert not set(self.ports.values()) & {8765, 8799}

    def start_store(self):
        self.store = Ledger(self.base / "farms.sqlite", lambda: self.now)
        self.stack.callback(self.store.close)
        self.store.social.monotonic = lambda: self.lease

    def rows(self, name):
        return [
            dict(
                name=other,
                phase="hosted" if other in self.hosted else "online",
                work=2,
                idle=9,
                wait=0,
                job=89,
            )
            for other in NAMES
            if other != name and other in self.shared
        ] + [
            dict(name=f"farm{i:03}", phase="online", work=1, idle=i, wait=0, job=89)
            for i in range(self.extras)
        ]

    def signal(self):
        for who, client in self.links.items():
            if Path(client.path).exists():
                notice = client.notice(self.working[who]["town"])
                assert game_link.exchange(client.path, notice)["ok"]

    def publish(self):
        for who, farm in self.farms.items():
            data = self.working[who]
            visible = who in self.shared
            data["town"] = {
                "neighbors": self.rows(who) if visible else [],
                "status": "ready" if visible else "paused",
                "phase": "hosted" if who in self.hosted else "online",
            }
            farm.sample = time.monotonic(), dict(data, ts=self.now)

    def tick(self, name, dt, complete=False):
        self.now += dt
        s = scene(self.now, name)
        s["weather"] = dict(ts=self.now, cpu="calm", ram="calm", gpu="unknown", disk="calm")
        s["town"] = dict(
            status="ready" if name in self.shared else "paused", neighbors=self.rows(name)
        )
        m = s["members"][0]
        m["round"] = f"turn{self.bump}"
        if complete:
            m.update(state="idle", action="本轮完成", confirmed=self.now)
            self.bump += 1
        self.working[name] = s
        farm = self.farms[name]
        farm.game.observe(s)
        farm.game.pending.join()
        farm.reels.observe(s, farm.game.appearance(self.now))
        farm.reels.pending.join()
        self.publish()

    def apply(self, q):
        who = q.get("who", "alice")
        op = q["op"]
        if op == "grow":
            for _ in range(q["count"]):
                self.tick(who, 12)
        elif op == "complete":
            self.tick(who, 3)
            self.tick(who, 3, True)
        elif op == "jump":
            self.tick(who, q["seconds"])
        elif op == "film":
            # Full-day synthetic snapshots. Only their allowlisted frame projections reach the browser.
            from ledger import day_at

            camera = self.farms[who].reels
            since = (day_at(self.now) + 1) * 86400 - 28800
            periods = q.get("periods", 288)
            for i in range(periods):
                self.now = since + i * 300
                if i in q.get("skip", []):
                    continue
                s = scene(self.now, who)
                s["weather"] = dict(
                    cpu="wind" if 65 <= i < 95 else "calm",
                    ram="rain" if 176 < i < 205 else "calm",
                    disk="calm",
                    gpu="unknown",
                )
                for j, m in enumerate(s["members"]):
                    m["project"] = "SENSITIVE_PLOT_" + str(j % 4)
                    if j < 11 and j > 5:
                        m["kind"] = "Codex"
                    m["friend"] = "art_" + str(j)
                    m["title"] = "SENSITIVE_TASK"
                    m["id"] = "SENSITIVE_IDENT_" + str(j)
                    if j < 11:
                        m["state"] = (
                            "idle"
                            if i < 72 or i > 244
                            else ("wait", "work", "idle", "work", "work", "idle")[(i // 12 + j) % 6]
                        )
                if 25 < i < 60:
                    s["members"] = []
                look = dict(
                    home=[1 if i < 144 else 2, 1, 1, 2, 3, 4],
                    beds=[1 + i % 4, 8, 10],
                    wear={"art_0": 3, "art_1": 4, "art_3": 2, "art_4": 1},
                )
                camera.observe(s, look)
                camera.pending.join()
            self.publish()
        elif op == "waiting":
            self.now += 90  # new synthetic observation, later than animation time in the browser
            self.working[who]["members"][1].update(state="wait", action="等待确认")
            self.publish()
        elif op == "landmarks":
            # Fast forward a few weeks of collective build actions. No database shortcuts.
            from plaza import WORKS

            def action(op, **kw):
                return self.store.request(
                    who + "_virtual", dict(op=op, rid=secrets.token_hex(16), **kw)
                )

            if not self.apply(dict(op="status", who=who))["started"]:
                action("start")
            for site, (_, need, _) in WORKS.items():
                for item, n in need.items():
                    left = (
                        n
                        - self.apply(dict(op="status", who=who))["plaza"]["sites"][site]["given"][
                            item
                        ]
                    )
                    while left:
                        self.tick(who, 86400)
                        self.apply(dict(op="fund", who=who))
                        qty = min(10, left)
                        action("supply", item=item, count=qty)
                        action("donate", site=site, item=item, count=qty)
                        left -= qty
        elif op == "seasons":
            # Simulate a single household tending once per day, never setting counters directly.
            for _ in range(q["days"]):
                self.now += 86400
                self.store.request(who + "_virtual", dict(op="tend", rid=secrets.token_hex(16)))
            self.publish()
        elif op == "roll":
            self.store.social.roll = lambda n: q["value"]
        elif op == "expire":
            self.lease += 20
        elif op == "features":
            self.store.neighbors = bool(q.get("neighbors", True))
            self.store.square = bool(q.get("square", True))
        elif op == "pulse":
            self.signal()
        elif op == "neighbors":
            self.extras = q["count"]
            self.publish()
            self.signal()
        elif op == "share":
            path = self.links[who].stop_file
            if q["on"]:
                self.shared.add(who)
                if path.exists():
                    path.unlink()
            else:
                self.shared.discard(who)
                path.touch()
            self.publish()
            self.signal()
        elif op == "host":
            self.hosted.add(who)
            self.publish()
        elif op == "offline":
            self.links[who].path = self.base / "missing"
        elif op == "online":
            self.links[who].path = Path(self.stations[who].server_address)
        elif op == "restart":
            self.store.close()
            self.start_store()
            for uds in self.stations.values():
                uds.ledger = self.store
            self.signal()
        elif op == "shift":
            self.farms[who].game = self.links[q["to"]]
            receiver = self.farms[who]
            receiver.reels = self.farms[q["to"]].reels
            self.working[who] = self.working[q["to"]]
            self.publish()
        elif op == "status":
            return self.store.request(who + "_virtual", {"op": "view"})["farm"]
        elif op == "fund":
            # Simulate a burst of confirmed completions with the normal settlement code.
            self.tick(who, 3)
            n = q.get("n", 40)
            ends = [game_link.opaque("fake", who, self.now, i) for i in range(n)]
            self.now += 3
            self.store.request(
                who + "_virtual", dict(op="observe", ts=self.now, span=3, busy=3, events=ends)
            )
            self.publish()
        else:
            raise ValueError(op)
        return {"ts": self.now}


def emit(data):
    print("@market " + json.dumps(data, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    # More fictional farms for the optional browser stress test.
    if sys.argv[1:] == ["--full-browser-town"]:
        NAMES += tuple(f"yard{i:02}" for i in range(28))
    elif sys.argv[1:]:
        raise SystemExit("unknown market fixture")
    os.umask(0o077)
    with contextlib.ExitStack() as stack:
        folder = stack.enter_context(tempfile.TemporaryDirectory(prefix="market-"))
        world = World(stack, folder)
        emit(world.ports)
        for line in sys.stdin:
            try:
                emit(world.apply(json.loads(line)))
            except Exception:
                traceback.print_exc()
                emit({"error": "control failed"})
