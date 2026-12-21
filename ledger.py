"""Private farm rules and SQLite transaction boundary. No observer imports or raw session IDs."""

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import threading
import time

from town import encode

SCHEMA = 3
DAY_CAP = 240
TURN_REWARD = 6
MAX_GAP = 12
MAX_STOCK = 9999
PLOTS = 3
ANCHORS = ("bridge", "orchard", "mill", "grove")
CROPS = {
    "carrot": dict(label="胡萝卜", duration=120, price=3, value=24, xp=5, starter=4),
    "tomato": dict(label="番茄", duration=480, price=5, value=40, xp=10, starter=3),
    "sun": dict(label="向日葵", duration=1200, price=8, value=64, xp=18, starter=2),
}
# Item code, Chinese name, inventory group, price, required farm level, required bond.
CATALOG = {
    "lamp": ("萤火路灯", "decor", 20, 1, 0),
    "flower": ("蜜蜂花圃", "decor", 25, 1, 0),
    "bench": ("橡木长椅", "decor", 36, 1, 0),
    "arch": ("紫藤花架", "decor", 65, 2, 0),
    "loft": ("莓果小屋", "home", 96, 1, 0),
    "glass": ("云朵温室", "home", 170, 3, 0),
    "bow": ("樱桃领结", "wear", 18, 1, 0),
    "hat": ("麦田草帽", "wear", 32, 1, 0),
    "crown": ("挚友花冠", "wear", 48, 1, 12),
    "winter": ("莓雪冬装", "wear", 90, 3, 0),
    "pup": ("柴犬 · 麦麦", "pet", 68, 1, 0),
    "kitty": ("花猫 · 蜜糖", "pet", 56, 1, 0),
    "chick": ("小鸡 · 蛋黄", "pet", 115, 2, 0),
}
MATERIALS = {"wood": ("木料", 4), "stone": ("青石", 6)}
LEVELS = (0, 25, 85, 210, 450, 900, 1800, 3600, 7200)
SCENES = ("seed", "sprout", "green", "ripe")
BOOK = dict(
    crops=CROPS,
    items=CATALOG,
    materials=MATERIALS,
    levels=LEVELS,
    cap=DAY_CAP,
    reward=TURN_REWARD,
    anchors=ANCHORS,
)

SOCIAL_ACTIONS = {
    "setting": ("option", "on"),
    "visit": ("target", "item"),
    "gift": ("target", "item"),
    "reply": ("target", "letter", "item"),
    "pick": ("target", "slot", "cycle"),
    "seen": ("letter",),
    "readall": (),
    "mute": ("letter",),
    "unmute": ("ban",),
    "eat": ("item",),
}

PLAZA_ACTIONS = {
    "supply": ("item", "count"),
    "donate": ("site", "item", "count"),
    "tend": (),
    "event": ("code",),
    "play": ("site",),
}

CLIENT_ACTIONS = {
    **SOCIAL_ACTIONS,
    **PLAZA_ACTIONS,
    "start": (),
    "daily": (),
    "snack": (),
    "water": (),
    "plant": ("slot", "item"),
    "harvest": ("slot", "cycle"),
    "buy": ("item",),
    "place": ("item", "anchor"),
    "remove": ("item",),
    "equip": ("item",),
    "dress": ("item", "friend"),
    "bond": ("values",),
    "reset": (),
}
HEX = re.compile("[a-f0-9]{32}")
TAG = re.compile("[a-f0-9]{24}")


def integer(x):
    return type(x) is int


class Reject(ValueError):
    """A player-facing, fixed message. No user supplied text in errors."""


def require(ok, reason="参数有误"):
    if not ok:
        raise Reject(reason)


def token():
    return secrets.token_hex(12)


def night_at(ts):
    return (ts + 28800) % 86400 // 3600 not in range(6, 19)


def day_at(ts):
    return (ts + 28800) // 86400


def level(save):
    return sum(save["xp"] >= n for n in LEVELS)


def new_save(day):
    return dict(
        tag=token(),
        day=day,
        checkpoint=0,
        earned=0,
        coins=0,
        xp=0,
        growth=0,
        watered=False,
        bonus=False,
        supper=False,
        started=False,
        harvests={},
        bag={},
        decor={},
        slots=[None] * PLOTS,
        home="",
        pet="",
        outfits={},
        bonds={},
        turns=0,
        version=0,
    )


def grant(s, amount):
    paid = max(0, min(DAY_CAP - s["earned"], amount))
    s["earned"] += paid
    s["coins"] += paid
    return paid


def add(s, item, count=1):
    updated = s["bag"].get(item, 0) + count
    require(updated >= 0, "库存不足")
    require(updated <= MAX_STOCK, "背包已满")
    if updated:
        s["bag"][item] = updated
    else:
        s["bag"].pop(item, None)


def spend(s, price):
    require(s["coins"] >= price, "金币不够，先去收菜吧")
    s["coins"] -= price


def new_crop(s, item, ready=False):
    return dict(
        crop=item,
        born=s["growth"] - (CROPS[item]["duration"] if ready else 0),
        cycle=token(),
        picked=False,
    )


def describe(s, slot):
    if slot is None:
        return None
    duration = CROPS[slot["crop"]]["duration"]
    current = min(duration, max(0, s["growth"] - slot["born"]))
    step = (
        3
        if current == duration
        else 2
        if current * 100 >= 45 * duration
        else 1
        if current * 10 >= duration
        else 0
    )
    return dict(
        crop=slot["crop"],
        cycle=slot["cycle"],
        stage=SCENES[step],
        seconds=current,
        total=duration,
        picked=slot["picked"],
    )


def validate(q, *, private=False):
    require(type(q) is dict and type(q.get("op")) is str)
    op = q["op"]
    if op == "view":
        require(set(q) == {"op"})
        return
    if op == "porch":
        require(
            set(q) == {"op", "target"} and type(q["target"]) is str and TAG.fullmatch(q["target"])
        )
        return
    if op == "observe" and private:
        require(set(q) == {"op", "ts", "span", "busy", "events"})
        require(all(integer(q[k]) for k in ("ts", "span", "busy")))
        require(0 <= q["busy"] <= q["span"] <= MAX_GAP)
        require(
            type(q["events"]) is list
            and len(q["events"]) <= 128
            and all(type(e) is str and HEX.fullmatch(e) for e in q["events"])
        )
        require(not q["events"] or q["span"] > 0)
        return
    require(op in CLIENT_ACTIONS and set(q) == {"op", "rid", *CLIENT_ACTIONS[op]})
    require(type(q["rid"]) is str and HEX.fullmatch(q["rid"]))
    for key in CLIENT_ACTIONS[op]:
        value = q[key]
        if key == "count":
            require(integer(value) and 1 <= value <= 10)
        elif key == "slot":
            require(integer(value) and 0 <= value < PLOTS)
        elif key == "values":
            require(type(value) is dict and 1 <= len(value) <= 128)
            for name, total in value.items():
                require(
                    type(name) is str
                    and HEX.fullmatch(name)
                    and integer(total)
                    and 1 <= total <= 9999
                )
        elif key == "on":
            require(type(value) is bool)
        elif key in ("cycle", "target", "letter", "ban"):
            require(type(value) is str and TAG.fullmatch(value))
        elif key == "friend":
            require(type(value) is str and HEX.fullmatch(value))
        else:
            require(type(value) is str and len(value) <= 24 and re.fullmatch("[a-z0-9_]*", value))


def purchase(s, item):
    if item in CROPS:
        spend(s, CROPS[item]["price"])
        add(s, item)
        return
    require(item in CATALOG)
    _, group, cost, need, bond = CATALOG[item]
    require(level(s) >= need, "农场等级还不够")
    require(max(s["bonds"].values(), default=0) >= bond, "先与一位伙伴攒够亲密度")
    require(not s["bag"].get(item), "已经拥有啦")
    spend(s, cost)
    add(s, item)


def manage(s, q):
    op, item = q["op"], q.get("item")
    if op == "start":
        require(not s["started"], "已经领过种子啦")
        s["started"] = True
        for seed, spec in CROPS.items():
            add(s, seed, spec["starter"])
        s["slots"][0] = new_crop(s, "carrot", True)
        return {"note": "欢迎回家！第一块地可以试收了"}
    if op == "bond":
        for friend, total in q["values"].items():
            s["bonds"][friend] = max(total, s["bonds"].get(friend, 0))
        return {"note": "亲密度已保存"}
    require(s["started"], "请先去菜园领种子")
    if op == "daily":
        require(not s["bonus"], "今天已领过补给")
        s["bonus"] = True
        for seed in CROPS:
            add(s, seed)
        return {"note": "三种种子各补充 1 颗"}
    if op == "water":
        require(not s["watered"], "今天浇过水啦")
        require(
            any(slot and describe(s, slot)["stage"] != "ripe" for slot in s["slots"]),
            "还没有需要浇水的作物",
        )
        s["watered"] = True
        s["growth"] += 60
        return {"note": "浇水完成，所有作物生长 1 分钟"}
    if op == "plant":
        require(item in CROPS)
        require(s["slots"][q["slot"]] is None, "这块地已经种好啦")
        add(s, item, -1)
        s["slots"][q["slot"]] = new_crop(s, item)
        return {"note": CROPS[item]["label"] + "播种成功"}
    if op == "harvest":
        slot = s["slots"][q["slot"]]
        require(slot and slot["cycle"] == q["cycle"], "这茬已经收过了")
        require(describe(s, slot)["stage"] == "ripe", "作物还没成熟")
        seed = slot["crop"]
        spec = CROPS[seed]
        s["slots"][q["slot"]] = None
        s["harvests"][seed] = s["harvests"].get(seed, 0) + 1
        s["xp"] += spec["xp"]
        paid = grant(s, spec["value"])
        suffix = " · 今日金币已满" if s["earned"] == DAY_CAP else ""
        return {
            "note": f"收获{spec['label']} · +{paid} 金币 · +{spec['xp']} 经验{suffix}",
            "paid": paid,
            "harvest": seed,
        }
    if op == "buy":
        purchase(s, item)
        return {"note": "已放入背包"}
    if op == "reset":
        s.update(home="", pet="", decor={}, outfits={})
        return {"note": "院子恢复原貌，物品还在背包里"}
    if op == "dress" and item == "":
        s["outfits"].pop(q["friend"], None)
        return {"note": "已换回原装"}
    require(item in CATALOG and s["bag"].get(item, 0) > 0, "请先购买这件物品")
    _, group, _, _, bond = CATALOG[item]
    if op == "place":
        anchor = q["anchor"]
        require(group == "decor" and anchor in ANCHORS)
        require(
            not any(v == anchor and k != item for k, v in s["decor"].items()), "这里已摆了别的装饰"
        )
        s["decor"][item] = anchor
    elif op == "dress":
        require(group == "wear")
        require(s["bonds"].get(q["friend"], 0) >= bond, "这位伙伴的亲密度还不够")
        s["outfits"][q["friend"]] = item
    elif op == "equip":
        require(group in ("pet", "home"))
        s[group] = item
    elif op == "remove":
        if group == "decor":
            require(item in s["decor"], "尚未摆放")
            del s["decor"][item]
        else:
            require(group in ("home", "pet") and s[group] == item, "尚未装备")
            s[group] = ""
        return {"note": "已收回背包"}
    else:
        raise Reject("还不能这样使用")
    return {"note": "装扮已保存"}


class Ledger:
    """A short transaction per command. Retries return the first receipt plus the latest balance."""

    def __init__(self, path, clock=time.time, *, neighbors=True, square=True):
        from neighborhood import Neighborhood

        from plaza import Plaza

        self.social = Neighborhood(self)
        self.plaza = Plaza(self)
        self.neighbors = neighbors
        self.square = square
        self.path = Path(path)
        self.clock = clock
        self.lock = threading.RLock()
        parent = self.path.parent
        if (
            not self.path.is_absolute()
            or parent.resolve(strict=True) != parent
            or parent.stat().st_uid != os.getuid()
            or parent.stat().st_mode & 0o077
        ):
            raise PermissionError("game data directory must be private")
        for suffix in ("", "-shm", "-wal", "-journal"):
            candidate = Path(str(self.path) + suffix)
            try:
                info = candidate.lstat()
            except FileNotFoundError:
                continue
            if (
                info.st_uid != os.getuid()
                or not stat.S_ISREG(info.st_mode)
                or info.st_nlink != 1
                or info.st_mode & 0o077
            ):
                raise PermissionError("unexpected save file")
        if not self.path.exists():
            fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            os.close(fd)
        self.db = sqlite3.connect(
            self.path, timeout=2, isolation_level=None, check_same_thread=False
        )
        try:
            self.db.execute("PRAGMA trusted_schema=OFF")
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA synchronous=FULL")
            self.migrate()
        except Exception:
            self.db.close()
            raise

    @contextmanager
    def atomic(self):
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield
                self.db.commit()
            except BaseException:
                self.db.rollback()
                raise

    def migrate(self):
        with self.atomic():
            number = self.db.execute("PRAGMA user_version").fetchone()[0]
            if number > SCHEMA:
                raise RuntimeError("newer farm schema, restore a matching snapshot")
            if number < 1:
                self.db.execute(
                    "CREATE TABLE farms(owner TEXT PRIMARY KEY,tag TEXT NOT NULL UNIQUE,data BLOB NOT NULL)"
                )
                self.db.execute(
                    "CREATE TABLE paid(owner TEXT,event TEXT,PRIMARY KEY(owner,event)) WITHOUT ROWID"
                )
                self.db.execute(
                    "CREATE TABLE receipts(owner TEXT,rid TEXT,digest BLOB,result BLOB,PRIMARY KEY(owner,rid)) WITHOUT ROWID"
                )
                self.db.execute("PRAGMA user_version=1")
            if number < 2:
                from neighborhood import migrate

                migrate(self.db)
                self.db.execute("PRAGMA user_version=2")
            if number < 3:
                self.plaza.migrate()
                self.db.execute("PRAGMA user_version=3")

    def close(self):
        with self.lock:
            self.db.close()

    def load(self, owner, day):
        row = self.db.execute("SELECT data FROM farms WHERE owner=?", (owner,)).fetchone()
        s = json.loads(row[0]) if row else new_save(day)
        dirty = not row
        if s["day"] < day:
            s.update(day=day, earned=0, watered=False, bonus=False, supper=False, turns=0)
            dirty = True
        return s, dirty

    def save(self, owner, s):
        require(
            s["coins"] >= 0
            and 0 <= s["earned"] <= DAY_CAP
            and all(0 < v <= MAX_STOCK for v in s["bag"].values())
        )
        if "neighborhood" in s and s["pet"] != "pup":
            s["neighborhood"]["prefs"]["guard"] = False
        s["version"] += 1
        self.db.execute(
            "INSERT INTO farms VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET data=excluded.data",
            (owner, s["tag"], encode(s)),
        )

    def settle(self, owner, s, q, now):
        end = q["ts"]
        require(-1 <= now - end <= MAX_GAP, "采样已过期")
        last = s["checkpoint"]
        if last >= end:
            return False
        s["checkpoint"] = end
        if (
            not last
            or end - last != q["span"]
            or s["day"] > day_at(end)
            or day_at(now) != day_at(end)
        ):
            return True
        s["growth"] += q["busy"]
        for event in q["events"]:
            if s["earned"] == DAY_CAP:
                break
            result = self.db.execute("INSERT OR IGNORE INTO paid VALUES (?,?)", (owner, event))
            if result.rowcount:
                s["turns"] += 1
                s["xp"] += 1
                grant(s, TURN_REWARD)
        return True

    def view(self, owner, s, now):
        if not self.neighbors:
            self.social.expire()
        data = {
            k: v
            for k, v in s.items()
            if k not in ("checkpoint", "growth", "slots", "neighborhood", "square")
        }
        data.update(
            social=self.social.view(owner, s, now) if self.neighbors else None,
            plaza=self.plaza.view(owner, s, now) if self.square else None,
            level=level(s),
            catalog=BOOK,
            slots=[describe(s, p) for p in s["slots"]],
            night=night_at(now),
        )
        return data

    def action(self, owner, s, q, now):
        if q["op"] in PLAZA_ACTIONS:
            return self.plaza.action(owner, s, q, now)
        if q["op"] in SOCIAL_ACTIONS:
            return self.social.action(owner, s, q, now)
        if q["op"] == "snack":
            require(s["started"] and night_at(now), "夜宵摊从傍晚七点开到早上六点")
            require(not s.get("supper"), "今天领过宵夜了")
            add(s, "sun")
            s["supper"] = True
            return {"note": "葵花小饼吃完啦 · 留下了 1 粒向日葵种子"}
        return manage(s, q)

    def request(self, owner, q):
        validate(q, private=True)
        op = q["op"]
        if op in SOCIAL_ACTIONS or op == "porch":
            require(self.neighbors, "邻里互动暂时休息")
        if op in PLAZA_ACTIONS:
            require(self.square, "广场暂时休息")
        with self.atomic():
            now = int(self.clock())
            self.social.sweep(now)
            s, dirty = self.load(owner, day_at(now))
            if op == "porch":
                return {"ok": True, "porch": self.social.porch(owner, s, q, now)}
            result = {}
            if op == "observe":
                if self.settle(owner, s, q, now) or dirty:
                    self.save(owner, s)
                from reels import appearance

                return {"ok": True, "look": appearance(s)}
            if op != "view":
                digest = hashlib.sha256(
                    json.dumps(q, sort_keys=True, separators=(",", ":")).encode()
                ).digest()
                row = self.db.execute(
                    "SELECT digest,result FROM receipts WHERE owner=? AND rid=?", (owner, q["rid"])
                ).fetchone()
                if row:
                    require(row[0] == digest, "操作编号已使用，请刷新")
                    result = json.loads(row[1])
                else:
                    require(day_at(now) >= s["day"], "服务器时间正在校正，请稍后再试")
                    result = self.action(owner, s, q, now)
                    self.db.execute(
                        "INSERT INTO receipts VALUES(?,?,?,?)",
                        (owner, q["rid"], digest, encode(result)),
                    )
                    dirty = True
            if dirty:
                self.save(owner, s)
                self.social.changed(
                    owner, s, op in ("setting", "mute", "unmute", "equip", "remove", "reset")
                )
            return {"ok": True, "result": result, "farm": self.view(owner, s, now)}
