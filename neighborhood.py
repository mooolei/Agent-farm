"""Opt-in garden visits. Short-lived permissions, durable game deliveries, no telemetry."""

from dataclasses import dataclass
import hashlib
import secrets
import time

from ledger import CROPS, TAG, add, day_at, describe, require, token
from town import valid_username

LIFETIME = 14 * 86400
MAIL_LIMIT = 48
GATE_TTL = 12
TREAT_LIMIT = 3
GIFT_ITEMS = ("chicken", "coffee", "tea")
GREETINGS = ("wave", "heart", "cheer")
SWITCHES = ("enabled", "picking", "guard", "quiet")
# Per sender and per recipient in Beijing days, then minimum elapsed seconds.
LIMITS = {"visit": (3, 20), "pick": (2, 90), "gift": (1, 0), "reply": (3, 0)}
DAILY = {"visit": 12, "pick": 6, "gift": 3, "reply": 6}


def migrate(db):
    db.execute("""CREATE TABLE letters(
        owner TEXT, id TEXT, peer TEXT, label TEXT, kind TEXT, incoming INTEGER,
        item TEXT, sent INTEGER, amount INTEGER, seen INTEGER, answered INTEGER,
        PRIMARY KEY(owner,id))""")
    db.execute("CREATE INDEX shelf ON letters(owner,sent DESC)")
    db.execute("CREATE INDEX expiration ON letters(sent)")


def get(save):
    return save.setdefault(
        "neighborhood",
        dict(
            prefs=dict.fromkeys(SWITCHES, False),
            muted={},
            pantry={},
            day=save["day"],
            tally={},
            pairs={},
        ),
    )


def daily(save, now):
    store = get(save)
    if store["day"] < save["day"]:
        # Cooldowns cross midnight, daily counters do not.
        recent = {key: [0, at] for key, (_, at) in store["pairs"].items() if at > now - 90}
        store.update(day=save["day"], tally={}, pairs=recent)
    return store


@dataclass
class Visitor:
    name: str
    tag: str
    nonce: str
    access: str
    until: float
    eligible: bool
    excluded: frozenset

    def allows(self, other):
        return self.eligible and other.tag != self.tag and other.tag not in self.excluded


class Neighborhood:
    """Used inside the ledger transaction. No persistent login list or presence history."""

    def __init__(self, ledger, monotonic=time.monotonic, roll=secrets.randbelow):
        self.ledger = ledger
        self.monotonic = monotonic
        self.roll = roll
        self.here = {}
        self.next_sweep = 0

    @property
    def db(self):
        return self.ledger.db

    def expire(self):
        now = self.monotonic()
        for owner, entry in list(self.here.items()):
            if now >= entry.until:
                del self.here[owner]
        return now

    def sweep(self, now):
        if now >= self.next_sweep:
            self.db.execute("DELETE FROM letters WHERE sent<=?", (now - LIFETIME,))
            self.next_sweep = now + 3600

    def pulse(self, owner, name, q):
        require(
            set(q) == {"op", "nonce", "live"}
            and q["op"] == "presence"
            and type(q["nonce"]) is str
            and TAG.fullmatch(q["nonce"])
            and type(q["live"]) is bool
            and valid_username(name)
        )
        with self.ledger.atomic():
            t = self.expire()
            entry = self.here.get(owner)
            if not q["live"]:
                if entry and q["nonce"] == entry.nonce:
                    self.here.pop(owner, None)
                return {"ok": True}
            if entry and entry.nonce == q["nonce"] and entry.name == name:
                entry.until = t + GATE_TTL
            else:
                # A re-used login name must revoke any lingering gate to the previous account.
                for key, v in list(self.here.items()):
                    if v.name == name:
                        del self.here[key]
                when = int(self.ledger.clock())
                save, dirty = self.ledger.load(owner, day_at(when))
                if dirty:
                    self.ledger.save(owner, save)
                self.here[owner] = Visitor(
                    name, save["tag"], q["nonce"], token(), t + GATE_TTL, False, frozenset()
                )
                self.changed(owner, save)
            return {"ok": True}

    def changed(self, owner, s, reset=False):
        entry = self.here.get(owner)
        if not entry:
            return
        data = get(s)
        prefs = data["prefs"]
        if reset:
            entry.access = token()
        entry.excluded = frozenset(data["muted"])
        entry.eligible = bool(s["started"] and prefs["enabled"] and not prefs["quiet"])

    def routes(self, owner):
        self.expire()
        sender = self.here.get(owner)
        if not sender or not sender.eligible:
            return
        for key, peer in self.here.items():
            if sender.allows(peer) and peer.allows(sender):
                # Includes both sessions and both policy revisions. No reusable farm tag on the wire.
                gate = hashlib.blake2s(
                    (sender.access + peer.access).encode(), digest_size=12
                ).hexdigest()
                yield key, peer, gate

    def destination(self, owner, s, target, now):
        for key, peer, gate in self.routes(owner):
            if not secrets.compare_digest(gate, target):
                continue
            other, _ = self.ledger.load(key, day_at(now))
            require(other["tag"] == peer.tag and day_at(now) >= other["day"], "院门暂时关闭")
            for first, second in ((s, other), (other, s)):
                d = get(first)
                require(
                    first["started"]
                    and d["prefs"]["enabled"]
                    and not d["prefs"]["quiet"]
                    and second["tag"] not in d["muted"],
                    "院门暂时关闭",
                )
            return key, peer, other
        require(False, "院门已关或权限有变化，请重新打开邻居卡片")

    def view(self, owner, s, now):
        d = daily(s, now)
        routes = list(self.routes(owner))
        gates = {peer.tag: gate for _, peer, gate in routes}
        mail = []
        for row in self.db.execute(
            """SELECT id,peer,label,kind,incoming,item,sent,amount,seen,answered FROM letters
               WHERE owner=? AND sent>? ORDER BY sent DESC,rowid DESC LIMIT ?""",
            (owner, now - LIFETIME, MAIL_LIMIT),
        ):
            ident, peer, label, kind, incoming, item, at, count, seen, answered = row
            mail.append(
                dict(
                    id=ident,
                    peer=label,
                    kind=kind,
                    incoming=bool(incoming),
                    item=item,
                    at=at,
                    count=count,
                    seen=bool(seen),
                    answered=bool(answered),
                    target=gates.get(peer, ""),
                    muted=peer in d["muted"],
                )
            )
        prefs = dict(d["prefs"])
        prefs["guard"] = prefs["guard"] and s["pet"] == "pup"
        return dict(
            prefs=prefs,
            live=owner in self.here,
            muted=list(d["muted"].values()),
            pantry=d["pantry"],
            remaining={
                k: v - d["tally"].get(k, 0) for k, v in {**DAILY, "eat": TREAT_LIMIT}.items()
            },
            yards=[dict(name=peer.name, target=gate) for _, peer, gate in routes],
            letters=mail,
            unread=sum(not entry["seen"] for entry in mail),
            retention=LIFETIME // 86400,
        )

    @staticmethod
    def allowance(d, tag, op, now):
        n, cooldown = LIMITS[op]
        uses, at = d["pairs"].get(tag + op, (0, 0))
        return dict(
            left=max(0, min(n - uses, DAILY[op] - d["tally"].get(op, 0))),
            wait=max(0, at + cooldown - now) if at else 0,
        )

    def porch(self, owner, s, q, now):
        _, peer, other = self.destination(owner, s, q["target"], now)
        d = daily(s, now)
        prefs = get(other)["prefs"]
        baskets = []
        if prefs["picking"]:
            for i, slot in enumerate(other["slots"]):
                if not slot or slot["picked"] or s["tag"] in slot.get("tried", []):
                    continue
                if describe(other, slot)["stage"] == "ripe":
                    baskets.append(dict(slot=i, cycle=slot["cycle"], crop=slot["crop"]))
        return dict(
            target=q["target"],
            picking=prefs["picking"],
            baskets=baskets,
            guard=prefs["guard"] and other["pet"] == "pup" and prefs["picking"],
            quotas={op: self.allowance(d, peer.tag, op, now) for op in LIMITS},
            pet=other["pet"],
            home=other["home"],
        )

    def letter(self, owner, ident, now):
        row = self.db.execute(
            "SELECT peer,label,kind,incoming,answered FROM letters WHERE owner=? AND id=? AND sent>?",
            (owner, ident, now - LIFETIME),
        ).fetchone()
        require(row is not None, "这封信不存在或已过期")
        return row

    def write(self, owner, ident, peer, kind, incoming, item, now):
        if kind not in ("gift", "reply"):
            # One daily entry per peer, direction, kind and item. Gifts keep their own reply key.
            cursor = self.db.execute(
                """UPDATE letters SET sent=?,amount=amount+1,seen=? WHERE owner=? AND peer=?
                   AND kind=? AND incoming=? AND item=? AND sent>=?""",
                (
                    now,
                    not incoming,
                    owner,
                    peer.tag,
                    kind,
                    incoming,
                    item,
                    day_at(now) * 86400 - 28800,
                ),
            )
            if cursor.rowcount:
                return
        self.db.execute(
            "INSERT INTO letters VALUES(?,?,?,?,?,?,?,?,1,?,0)",
            (owner, ident, peer.tag, peer.name, kind, incoming, item, now, not incoming),
        )
        self.db.execute(
            """DELETE FROM letters WHERE owner=? AND id IN (
            SELECT id FROM letters WHERE owner=? ORDER BY sent DESC,rowid DESC LIMIT -1 OFFSET ?)""",
            (owner, owner, MAIL_LIMIT),
        )

    def action(self, owner, s, q, now):
        op = q["op"]
        d = daily(s, now)
        prefs = d["prefs"]
        if op == "setting":
            option = q["option"]
            require(option in SWITCHES)
            if q["on"] and option == "guard":
                require(s["pet"] == "pup", "先从装扮里带柴犬回院子")
            if q["on"] and option == "enabled":
                self.expire()
                require(owner in self.here and s["started"], "请先开启小镇共享并领取种子")
            prefs[option] = q["on"]
            return dict(note="邻里偏好已更新")
        if op == "seen":
            self.letter(owner, q["letter"], now)
            self.db.execute(
                "UPDATE letters SET seen=1 WHERE owner=? AND id=?", (owner, q["letter"])
            )
            return dict(note="已读")
        if op == "readall":
            self.db.execute("UPDATE letters SET seen=1 WHERE owner=?", (owner,))
            return dict(note="全部标为已读")
        if op == "mute":
            peer, label, *_ = self.letter(owner, q["letter"], now)
            require(peer not in d["muted"] and len(d["muted"]) < 512)
            d["muted"][peer] = dict(name=label, ban=token())
            return dict(note="已静音，双方暂时不再往来")
        if op == "unmute":
            tag = next((k for k, v in d["muted"].items() if v["ban"] == q["ban"]), None)
            require(tag is not None)
            del d["muted"][tag]
            return dict(note="已取消静音")
        if op == "eat":
            item = q["item"]
            require(item in GIFT_ITEMS and d["pantry"].get(item, 0) > 0, "还没有这份点心")
            require(d["tally"].get(op, 0) < TREAT_LIMIT, "今天吃饱啦")
            require(
                any(row and describe(s, row)["stage"] != "ripe" for row in s["slots"]),
                "先种一颗种子吧",
            )
            d["pantry"][item] -= 1
            d["tally"][op] = d["tally"].get(op, 0) + 1
            s["growth"] += 15
            return dict(note="分享给全家 · 作物生长 15 秒")
        require(op in LIMITS)
        dest, peer, other = self.destination(owner, s, q["target"], now)
        destination = get(other)
        allow = self.allowance(d, peer.tag, op, now)
        require(allow["left"] > 0, "今天的次数用完啦")
        require(allow["wait"] == 0, "给邻居歇一会儿吧")
        effect = op
        item = q.get("item", "")
        if op == "visit":
            require(item in GREETINGS)
            note = "小猫出门串门啦"
        elif op in ("gift", "reply"):
            require(item in GIFT_ITEMS)
            if op == "reply":
                tag, _, kind, incoming, answered = self.letter(owner, q["letter"], now)
                require(
                    tag == peer.tag and kind == "gift" and incoming and not answered, "无法重复回礼"
                )
                self.db.execute(
                    "UPDATE letters SET answered=1, seen=1 WHERE owner IN (?,?) AND id=?",
                    (owner, dest, q["letter"]),
                )
            new_total = destination["pantry"].get(item, 0) + 1
            require(new_total <= 9999, "对方的点心盒已满")
            destination["pantry"][item] = new_total
            note = "礼物已送达" if op == "gift" else "回礼已送达"
        else:
            require(destination["prefs"]["picking"], "这家没有开放摘菜")
            slot = other["slots"][q["slot"]]
            require(
                slot and slot["cycle"] == q["cycle"] and describe(other, slot)["stage"] == "ripe",
                "这茬已经收走或还没成熟",
            )
            require(
                not slot["picked"] and s["tag"] not in slot.get("tried", []), "这块地已经摘过啦"
            )
            item = slot["crop"]
            if destination["prefs"]["guard"] and other["pet"] == "pup" and self.roll(100) < 50:
                slot.setdefault("tried", []).append(s["tag"])
                effect = "caught"
                note = "汪！被麦麦逮到啦，这茬不能再试了"
            else:
                slot["picked"] = True
                add(s, item)
                note = "摘到一份" + CROPS[item]["label"] + "，留下 1 粒种子。主人的收成不受影响"
        previous = d["pairs"].get(peer.tag + op, [0, 0])[0]
        d["pairs"][peer.tag + op] = [previous + 1, now]
        d["tally"][op] = d["tally"].get(op, 0) + 1
        ident = token()
        self.write(owner, ident, peer, effect, False, item, now)
        self.write(dest, ident, self.here[owner], effect, True, item, now)
        if op != "visit":
            self.ledger.save(dest, other)
        return dict(note=note, effect=effect, item=item)
