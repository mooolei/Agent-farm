"""A local winter festival for four fictional households. No sensors or login hooks."""

import argparse
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import secrets
import signal
import sys
import tempfile
import threading
import time

if sys.platform == "linux":
    import reels
    from game_link import LocalLink, opaque
    from ledger import Ledger
    from plaza import calendar
    from server import Farm, Handler, capture

FAMILIES = ("橘子", "小满", "松果", "云朵")
ZONE = timezone(timedelta(hours=8))
CAST = (
    ("Codex", "猫爪书屋", "给猫片盖上爪印", "绘制素材"),
    ("Claude", "汽水工坊", "调一杯蜜桃苏打", "读取文件"),
    ("Codex", "像素菜园", "给胡萝卜加点雨水", "执行命令"),
    ("Claude", "月牙水车", "排练冬夜合奏", "编写代码"),
    ("Claude", "猫爪书屋", "整理猫片的拍摄日期", "思考中"),
    ("Codex", "汽水工坊", "试试气泡会飘多高", "调用工具"),
    ("Claude", "像素菜园", "更新小菜谱", "检索代码"),
    ("Codex", "月牙水车", "画一条蓝色的小鱼", "绘制素材"),
)


def scene(name, stamp, elapsed, *, replay=False):
    """The same fictional work stream drives the display, rewards and recorder."""
    members = []
    season = (elapsed // (4500 if replay else 45)) % 4
    for i, (kind, project, title, task) in enumerate(CAST):
        phase = (elapsed // 1800 + i) % 6 if replay else (elapsed + i * 9) % 90
        if replay:
            state = (
                "idle"
                if elapsed < 21600 or elapsed >= 82800
                else ("work", "idle", "work", "wait", "work", "idle")[phase]
            )
        elif i == 0:
            state = "idle" if phase >= 75 else "work"
        elif i == 1:
            state = "wait" if 12 <= phase < 38 else "work"
        else:
            state = "work" if i in (2, 3) else "idle"
        action = {"idle": "本轮完成", "wait": "等待确认", "work": task}[state]
        start = stamp - 600 - i * 237 - elapsed
        last = stamp if state == "work" else stamp - (phase - 75 if i == 0 and not replay else 12)
        ident = opaque(name, i)
        member = dict(
            id=ident,
            name=f"{kind}-{i // 2 + 1:02d}",
            kind=kind,
            project=project,
            state=state,
            title=title,
            action=action,
            start=start,
            last=last,
            events=[[last, action], [start, "收到消息"]],
            source="节日试玩 · 虚构成员",
            today=dict(
                work=360 + i * 71 + elapsed,
                idle=i * 13,
                done=i + 1,
                late=0,
                tokens=1400 * (i + 1) if kind == "Codex" else None,
            ),
        )
        if i == 0 and not replay:
            member["round"] = str(elapsed // 90)
            if state == "idle":
                member["confirmed"] = last
        members.append(member)
    ranks = [dict(id=m["id"], name=m["name"], **m["today"]) for m in members]
    for n in range(8 + FAMILIES.index(name)):
        members.append(
            dict(
                id=opaque(name, "job", n),
                name=f"计算-{n + 1:02d}",
                kind="计算",
                project="月牙水车",
                title="导出片尾曲",
                state="job",
                action="计算进程存活",
                start=stamp - 450 - elapsed,
                last=stamp,
                workers=2,
                events=[],
                today={},
                source="节日试玩 · 虚构计算",
            )
        )
    return dict(
        ts=stamp,
        offset=28800,
        practice=True,
        user=name,
        showNames=True,
        members=members,
        ranks=ranks,
        warnings=[],
        weather=dict(
            ts=stamp,
            cpu="wind" if season == 1 else "calm",
            gpu="bright" if season == 3 else "calm",
            ram="rain" if season == 2 else "calm",
            disk="calm",
        ),
        resources=dict(cores=2.4, rss=3.6, io=1.8, gpu=1, processes=68),
    )


def yesterday(camera, stamp):
    """Build a full day using the normal recording path. Missing samples stay blank."""
    clock = camera.clock
    try:
        for slot in range(288):
            if slot in (84, 85, 100):
                continue
            elapsed = slot * 300
            when = stamp + elapsed
            camera.clock = lambda: when
            sample = scene(FAMILIES[0], when, elapsed, replay=True)
            if 24 <= slot < 48:
                sample["members"] = []
            camera.observe(
                sample,
                dict(
                    home=[1 if slot < 144 else 2, 1, 1, 2, 3, 4],
                    beds=[1 + (slot // 12) % 4, 8, 10],
                ),
            )
            camera.pending.join()
    finally:
        camera.clock = clock


class Festival:
    def __init__(self, stack, folder, port):
        self.now = int(datetime(2026, 12, 23, tzinfo=ZONE).timestamp())
        self.book = Ledger(folder / "town.sqlite", lambda: self.now)
        stack.callback(self.book.close)
        self.houses = {}
        for index, name in enumerate(FAMILIES):
            farm = stack.enter_context(Farm(("127.0.0.1", 0 if index else port), Handler))
            farm.game = LocalLink(self.book, name, neighbor=name)
            stack.callback(farm.game.close)
            base = folder / name
            base.mkdir(mode=0o700)
            farm.reels = reels.Recorder(base, lambda: self.now)
            stack.callback(farm.reels.close)
            self.houses[name] = farm
        yesterday(self.houses[FAMILIES[0]].reels, self.now)
        self.now += 86400
        self.now = next(e["start"] for e in calendar(self.now) if e["kind"] == "trader") + 60
        self.prepare()
        self.tick(0)
        for farm in self.houses.values():
            worker = threading.Thread(target=farm.serve_forever, args=(0.1,), daemon=True)
            worker.start()
            stack.callback(worker.join, 2)
            stack.callback(farm.shutdown)

    def prepare(self):
        def action(name, op, **fields):
            return self.book.request(name, dict(op=op, rid=secrets.token_hex(16), **fields))["farm"]

        # Seed play money with synthetic completions. All other steps use regular game rules.
        host, friend, guard, gardener = FAMILIES
        for name, farm in self.houses.items():
            farm.game.send(farm.game.notice(dict(status="ready")))
            self.book.request(name, dict(op="observe", ts=self.now - 3, span=0, busy=0, events=[]))
            self.book.request(
                name,
                dict(
                    op="observe",
                    ts=self.now,
                    span=3,
                    busy=3,
                    events=[opaque(name, "round", i) for i in range(32)],
                ),
            )
            action(name, "start")
            action(name, "setting", option="enabled", on=True)
            action(name, "setting", option="picking", on=True)
        for name in (host, friend):
            action(name, "supply", item="wood", count=3)
        action(friend, "donate", site="bridge", item="wood", count=3)
        action(gardener, "tend")
        action(guard, "buy", item="pup")
        action(guard, "equip", item="pup")
        action(guard, "setting", option="guard", on=True)
        action(host, "plant", slot=1, item="tomato")
        for item, anchor in (("lamp", "bridge"), ("flower", "orchard")):
            action(host, "buy", item=item)
            action(host, "place", item=item, anchor=anchor)
        action(host, "buy", item="kitty")
        action(host, "equip", item="kitty")
        yards = self.book.request(friend, dict(op="view"))["farm"]["social"]["yards"]
        target = next(row["target"] for row in yards if row["name"] == host)
        action(friend, "gift", target=target, item="chicken")

    def tick(self, elapsed):
        states = {name: scene(name, self.now, elapsed) for name in self.houses}
        doors = {name: house.server_port for name, house in self.houses.items()}
        for name, farm in self.houses.items():
            others = []
            for peer, state in states.items():
                if peer == name:
                    continue
                totals = {
                    k: sum(m["state"] == k for m in state["members"])
                    for k in ("work", "wait", "idle", "job")
                }
                others.append(dict(name=peer, phase="online", **totals))
            sample = states[name]
            sample["doors"] = doors
            sample["town"] = dict(status="ready", phase="online", neighbors=others)
            capture(farm, sample)

    def run(self, stop):
        print("冬日试玩 · 四户都是虚构角色，不读取会话，不接入真实小镇。")
        for name, farm in self.houses.items():
            print(f"{name}  http://127.0.0.1:{farm.server_port}/")
        print("从橘子家开始。点信箱给小满回礼，带三份木料去广场修桥，或到放映机里看昨天。")
        print("按 Ctrl+C 退出并清理临时存档。", flush=True)
        base, start = self.now, time.monotonic()
        while not stop.wait(3):
            elapsed = int(time.monotonic() - start)
            self.now = base + elapsed
            self.tick(elapsed)


def main():
    parser = argparse.ArgumentParser(description="冬日试玩 · 只使用虚构数据")
    parser.add_argument("--port", type=int, default=0, help="橘子家的本机端口，默认自动分配")
    args = parser.parse_args()
    if (
        sys.platform != "linux"
        or sys.version_info < (3, 11)
        or not os.getuid()
        or os.getuid() != os.geteuid()
    ):
        parser.error("请在 Linux 上使用普通账号和 Python 3.11+ 运行，离线故事请打开 web/index.html")
    if not 0 <= args.port <= 65535:
        parser.error("请选择 0 至 65535 范围内的端口")
    os.umask(0o077)
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    with tempfile.TemporaryDirectory(prefix="farm-demo-") as folder, ExitStack() as stack:
        Festival(stack, Path(folder).resolve(), args.port).run(stop)


if __name__ == "__main__":
    try:
        main()
    except OSError as exc:
        sys.exit(f"无法启动试玩，请检查端口或临时目录。{exc}")
