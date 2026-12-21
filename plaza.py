"""Transactional, anonymous common works and a deterministic Beijing calendar."""

from datetime import date, timedelta
import hashlib

from ledger import CROPS, MATERIALS, add, day_at, require, spend

WORKS = {
    "bridge": ("溪谷木桥", {"wood": 6}, "carrot"),
    "fountain": ("许愿喷泉", {"wood": 4, "stone": 12}, "tomato"),
    "cafe": ("花间咖啡馆", {"wood": 32, "stone": 16}, "sun"),
    "ride": ("旋转木马", {"wood": 64, "stone": 32}, "sun"),
}
# First day of the first lunar month, month*100 + day (HKO, Gregorian conversion).
# https://www.hko.gov.hk/en/gts/time/conversion.htm
FIRST = 2020
NEW_YEARS = (
    125,
    212,
    201,
    122,
    210,
    129,
    217,
    206,
    126,
    213,
    203,
    123,
    211,
    131,
    219,
    208,
    128,
    215,
    204,
    124,
    212,
    201,
    122,
    210,
    130,
    217,
    206,
    126,
    214,
    202,
    123,
)
EPOCH = date(1970, 1, 1)
ONE_DAY = 86400


def festival(d):
    if d.month == 12 and 22 <= d.day <= 26:
        return ("snow", date(d.year, 12, 22), 5)
    if 0 <= d.year - FIRST < len(NEW_YEARS):
        month, number = divmod(NEW_YEARS[d.year - FIRST], 100)
        eve = date(d.year, month, number) - timedelta(days=1)
        if 0 <= (d - eve).days < 16:
            return ("spring", eve, 16)
    return None


def calendar(now):
    """Rewards exist only in the specified window. No client clocks or late catch-up."""
    day = day_at(now)
    d = EPOCH + timedelta(days=day)
    midnight = day * ONE_DAY - 28800
    seed = hashlib.blake2s(f"v3:starlight:{day}".encode(), digest_size=8).digest()
    events = []

    def event(kind, start, end, gift, count=1, cost=0):
        events.append(
            dict(
                kind=kind,
                start=start,
                end=end,
                code=f"{kind}_{start}",
                item=gift,
                count=count,
                cost=cost,
                active=start <= now < end,
            )
        )

    season = festival(d)
    if season:
        kind, first, length = season
        start = (first - EPOCH).days * ONE_DAY - 28800
        event(kind, start, start + length * ONE_DAY, "sun", 5)
    for i, hour in enumerate((10 + seed[0] % 4, 15 + seed[1] % 4)):
        at = midnight + hour * 3600
        event("trader", at, at + 3600, ("tomato", "sun")[seed[2 + i] % 2], 3, 5)
    at = midnight + (19 + seed[4] % 4) * 3600 + seed[5] % 3 * 1200
    event("meteor", at, at + 1800, "sun", 2)
    return events


class Plaza:
    def __init__(self, ledger):
        self.ledger = ledger

    @property
    def db(self):
        return self.ledger.db

    def migrate(self):
        self.db.execute("""CREATE TABLE works(
            site TEXT PRIMARY KEY,
            wood INTEGER NOT NULL CHECK(wood>=0),
            stone INTEGER NOT NULL CHECK(stone>=0),
            finished INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID""")
        self.db.executemany("INSERT INTO works VALUES(?,0,0,0)", [(k,) for k in WORKS])
        self.db.execute("""CREATE TABLE tree(
            id INTEGER PRIMARY KEY CHECK(id=1), day INTEGER, today INTEGER, growth INTEGER)""")
        self.db.execute("INSERT INTO tree VALUES(1,0,0,0)")

    def view(self, owner, s, now):
        # The social view already expires leases under the same write lock.
        if owner not in self.ledger.social.here:
            return None
        day = day_at(now)
        bundle = s.get("square", {})
        date_id, today, growth = self.db.execute("SELECT day,today,growth FROM tree").fetchone()
        sites = {}
        for site, wood, stone, completed in self.db.execute("SELECT * FROM works"):
            name, goal, reward = WORKS[site]
            given = dict(wood=wood, stone=stone)
            share = sum(given.values()) * 100 // sum(goal.values())
            sites[site] = dict(
                label=name,
                required=goal,
                given=given,
                percent=share,
                phase=3 if completed else 2 if share >= 50 else int(share > 0),
                finished=completed,
                reward=reward,
                played=bundle.get(site, 0) >= day,
            )
        events = calendar(now)
        for e in events:
            e["claimed"] = bundle.get(e["kind"], 0) >= e["start"]
        return dict(
            now=now,
            events=events,
            sites=sites,
            tree=dict(
                growth=growth,
                today=today if date_id == day else 0,
                watered=bundle.get("tree", 0) >= day,
                stage=2 if growth >= 12 else int(growth >= 2),
                next=2 if growth < 2 else 12 if growth < 12 else (1 + growth // 30) * 30,
            ),
        )

    def contribute(self, record, day):
        if record.get("tree", 0) >= day:
            return False
        record["tree"] = day
        self.db.execute(
            """UPDATE tree SET today=CASE WHEN day=? THEN today+1 ELSE 1 END,
            day=?,growth=growth+1 WHERE id=1""",
            (day, day),
        )
        return True

    def action(self, owner, s, q, now):
        self.ledger.social.expire()
        require(owner in self.ledger.social.here, "小镇共享已暂停")
        require(s["started"], "请先去菜园领种子")
        day = day_at(now)
        require(self.db.execute("SELECT day FROM tree").fetchone()[0] <= day, "服务器时间正在校正")
        record = s.setdefault("square", {})
        op, item, site = q["op"], q.get("item"), q.get("site")
        if op == "tend":
            require(self.contribute(record, day), "今天已经照顾过中央树了")
            s["xp"] += 1
            return dict(note="小树喝饱啦 · 生长 +1 · 经验 +1", grew=True)
        if op == "event":
            event = next((e for e in calendar(now) if e["active"] and e["code"] == q["code"]), None)
            require(event, "活动不在进行中")
            kind = event["kind"]
            require(record.get(kind, 0) < event["start"], "这场活动的礼物已领取")
            spend(s, event["cost"])
            add(s, event["item"], event["count"])
            record[kind] = event["start"]
            label = CROPS[event["item"]]["label"]
            return dict(note=f"收到{label}种子 × {event['count']}", event=kind)
        if op == "supply":
            require(item in MATERIALS)
            label, cost = MATERIALS[item]
            spend(s, cost * q["count"])
            add(s, item, q["count"])
            return dict(note=f"{label} × {q['count']} 已装进背包")
        require(site in WORKS)
        label, goal, reward = WORKS[site]
        wood, stone, complete = self.db.execute(
            "SELECT wood,stone,finished FROM works WHERE site=?", (site,)
        ).fetchone()
        if op == "play":
            require(complete, "还在施工中")
            require(record.get(site, 0) < day, "今天已经来过啦")
            record[site] = day
            add(s, reward)
            return dict(note=f"{label}纪念礼 · {CROPS[reward]['label']}种子 +1", played=site)
        require(op == "donate" and item in goal)
        require(not complete, "已经竣工啦，物资留在背包里")
        amounts = dict(wood=wood, stone=stone)
        amount = min(goal[item] - amounts[item], q["count"], s["bag"].get(item, 0))
        require(amount > 0, "物料已齐或库存不足")
        add(s, item, -amount)
        amounts[item] += amount
        finished = all(amounts[k] == value for k, value in goal.items())
        self.db.execute(
            "UPDATE works SET wood=?,stone=?,finished=? WHERE site=?",
            (amounts["wood"], amounts["stone"], now if finished else 0, site),
        )
        grew = self.contribute(record, day)
        s["xp"] += amount
        return dict(
            note=f"捐出{MATERIALS[item][0]} × {amount} · 经验 +{amount}"
            + (f" · {label}竣工！" if finished else " · 小树生长 +1" if grew else ""),
            grew=grew,
            donated=amount,
            completed=site if finished else "",
        )
