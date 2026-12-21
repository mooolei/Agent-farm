"""Multi-account game tests. All identities, timestamps, rewards and workloads are synthetic."""

import json
import secrets
import sqlite3
import tempfile
import unittest
import threading
import time
import game_link
import game_service
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock

import ledger
from ledger import Ledger, Reject, token, validate
from neighborhood import LIFETIME, MAIL_LIMIT
from town import encode


def action(op, **kwargs):
    return dict(op=op, rid=secrets.token_hex(16), **kwargs)


class NeighborhoodTests(unittest.TestCase):
    def setUp(self):
        self.db = Path(self.enterContext(tempfile.TemporaryDirectory())) / "private.db"
        self.now = 1797566400
        self.t = 0
        self.non = {}
        self.names = ("alice", "bob", "clover", "root")
        self.book = Ledger(self.db, lambda: self.now)
        self.book.social.monotonic = lambda: self.t
        self.addCleanup(lambda: self.book.close())
        for name in self.names:
            self.pulse(name)
            self.do(name, "start")

    def pulse(self, who, on=True, rotate=False, as_name=None):
        if rotate or who not in self.non:
            self.non[who] = token()
        self.book.social.pulse(
            who, as_name or who, dict(op="presence", live=on, nonce=self.non[who])
        )

    def view(self, who):
        return self.book.request(who, {"op": "view"})["farm"]

    def social(self, who):
        return self.view(who)["social"]

    def do(self, who, op, **kwargs):
        return self.book.request(who, action(op, **kwargs))

    def opt(self, who, option="enabled", on=True):
        return self.do(who, "setting", option=option, on=on)["farm"]["social"]

    def setup_open(self):
        for who in self.names:
            self.opt(who)

    def gate(self, who, peer):
        return next((x["target"] for x in self.social(who)["yards"] if x["name"] == peer), "")

    def card(self, who, peer):
        return self.book.request(who, dict(op="porch", target=self.gate(who, peer)))["porch"]

    def send(self, who, peer, op="gift", item="tea", **kwargs):
        return self.do(who, op, target=self.gate(who, peer), item=item, **kwargs)

    def race(self, requests):
        def attempt(pair):
            try:
                return self.book.request(*pair)
            except Reject:
                return None

        with ThreadPoolExecutor(max_workers=12) as pool:
            return [v for v in pool.map(attempt, requests) if v]

    def ripe(self, who, slot=0):
        with self.book.atomic():
            s, _ = self.book.load(who, ledger.day_at(self.now))
            s["slots"][slot] = ledger.new_crop(s, "carrot", True)
            self.book.save(who, s)
            return s["slots"][slot]["cycle"]

    def pick(self, who, peer, slot=0):
        return action(
            "pick",
            target=self.gate(who, peer),
            slot=slot,
            cycle=self.view(peer)["slots"][slot]["cycle"],
        )

    def test_mutual_opt_in_revoke_and_login_reuse(self):
        self.assertFalse(self.social("alice")["prefs"]["enabled"])
        self.opt("alice")
        self.assertFalse(self.gate("alice", "bob"))
        self.opt("bob")
        old = self.gate("alice", "bob")
        self.assertTrue(old)
        self.assertFalse(self.card("alice", "bob")["baskets"])
        self.opt("bob", "picking")
        self.assertNotEqual(self.gate("alice", "bob"), old)
        with self.assertRaises(Reject):
            self.do("alice", "gift", target=old, item="tea")
        for option, on in (("quiet", True), ("enabled", False)):
            old = self.gate("alice", "bob")
            self.opt("bob", option, on)
            self.assertFalse(self.gate("alice", "bob"))
            with self.assertRaises(Reject):
                self.do("alice", "visit", item="wave", target=old)
            self.opt("bob", option, not on)
        old = self.gate("alice", "bob")
        self.pulse("bob", False)
        with self.assertRaises(Reject):
            self.do("alice", "gift", item="tea", target=old)
        self.pulse("bob")
        self.assertNotEqual(self.gate("alice", "bob"), old)
        old = self.gate("alice", "bob")
        self.t += 13
        self.pulse("alice")
        with self.assertRaises(Reject):
            self.book.request("alice", dict(op="porch", target=old))
        self.pulse("bob")
        self.pulse("recycled", as_name="bob")
        self.assertFalse(self.gate("alice", "bob"))
        self.assertFalse(self.view("recycled")["started"])
        self.assertFalse(self.social("recycled")["letters"])

    def test_delivery_and_next_day_return_race(self):
        self.setup_open()
        p = action("gift", item="chicken", target=self.gate("alice", "bob"))
        first = self.book.request("alice", p)
        for result in self.race([("alice", p)] * 28):
            self.assertEqual(result["result"], first["result"])
        self.assertEqual(self.social("bob")["pantry"], {"chicken": 1})
        self.assertEqual(self.social("bob")["unread"], 1)
        msg = self.social("bob")["letters"][0]
        self.assertFalse(self.social("root")["letters"])
        with self.assertRaises(Reject):
            self.do("clover", "seen", letter=msg["id"])
        with self.assertRaises(Reject):
            self.send("bob", "root", "reply", "tea", letter=msg["id"])
        with self.assertRaises(Reject):
            self.send("alice", "bob", "reply", "tea", letter=msg["id"])
        self.now += 86400
        self.book.close()
        self.book = Ledger(self.db, lambda: self.now)
        self.book.social.monotonic = lambda: self.t
        self.assertFalse(self.social("bob")["letters"][0]["target"])
        for name in self.names:
            self.pulse(name)
        with self.assertRaises(Reject):
            self.do("bob", "gift", item="tea", target=msg["target"])
        target = self.gate("bob", "alice")
        replies = [
            ("bob", action("reply", letter=msg["id"], item="coffee", target=target))
            for _ in range(48)
        ]
        self.assertEqual(len(self.race(replies)), 1)
        self.assertEqual(self.social("alice")["pantry"], {"coffee": 1})
        self.assertEqual(self.social("bob")["unread"], 0)
        for name in ("bob", "alice"):
            notes = self.social(name)["letters"]
            self.assertEqual(len(notes), 2)
            self.assertTrue(next(ltr for ltr in notes if ltr["kind"] == "gift")["answered"])
            self.assertNotIn("pairs", json.dumps(notes))
        self.do("alice", "readall")
        self.assertEqual(self.social("alice")["unread"], 0)
        with self.assertRaises(Reject):
            self.do("alice", "eat", item="coffee")
        self.do("alice", "plant", slot=1, item="tomato")
        result = self.do("alice", "eat", item="coffee")["farm"]
        self.assertEqual(result["slots"][1]["seconds"], 15)
        self.assertEqual(result["social"]["pantry"]["coffee"], 0)
        with self.assertRaises(Reject):
            self.do("alice", "eat", item="coffee")

    def test_merge_limits_and_mute(self):
        self.setup_open()
        for _ in range(3):
            self.send("alice", "bob", "visit", "wave")
            with self.assertRaises(Reject):
                self.send("alice", "bob", "visit", "wave")
            self.now += 20
        with self.assertRaises(Reject):
            self.send("alice", "bob", "visit", "wave")
        note = self.social("bob")["letters"][0]
        self.assertEqual((len(self.social("bob")["letters"]), note["count"]), (1, 3))
        self.do("bob", "seen", letter=note["id"])
        old = self.gate("alice", "bob")
        ban = self.do("bob", "mute", letter=note["id"])["farm"]["social"]["muted"][0]
        self.assertFalse(self.gate("bob", "alice"))
        with self.assertRaises(Reject):
            self.do("alice", "gift", target=old, item="tea")
        self.assertTrue(self.gate("bob", "root"))
        with self.assertRaises(Reject):
            self.do("clover", "unmute", ban=ban["ban"])
        self.do("bob", "unmute", ban=ban["ban"])
        self.assertNotEqual(old, self.gate("alice", "bob"))
        self.send("alice", "bob")
        with self.assertRaises(Reject):
            self.send("alice", "bob")
        self.send("alice", "root")
        self.send("alice", "clover")
        self.assertEqual(self.social("alice")["remaining"]["gift"], 0)
        self.now += LIFETIME + 2
        self.assertEqual(self.social("bob")["letters"], [])
        self.assertEqual(self.book.db.execute("select count(*) from letters").fetchone()[0], 0)
        with self.assertRaises(Reject):
            self.do("bob", "seen", letter=note["id"])

    def test_two_visitors_and_owner(self):
        self.setup_open()
        with self.assertRaises(Reject):
            self.book.request("alice", self.pick("alice", "bob"))
        self.opt("bob", "picking")
        self.assertEqual(len(self.card("alice", "bob")["baskets"]), 1)
        p = self.pick("alice", "bob")
        q = self.pick("clover", "bob")
        results = self.race([("alice", p), ("clover", q)])
        self.assertEqual(len(results), 1)
        self.assertEqual(sum(self.view(n)["bag"]["carrot"] for n in ("alice", "clover")), 9)
        self.assertEqual(self.view("bob")["coins"], 0)
        self.do("bob", "harvest", slot=0, cycle=p["cycle"])
        self.assertEqual(self.view("bob")["coins"], 24)
        self.now += 95
        for _ in range(5):
            cycle = self.ripe("bob")
            batch = [
                ("alice", self.pick("alice", "bob")),
                ("root", self.pick("root", "bob")),
                ("bob", action("harvest", slot=0, cycle=cycle)),
            ]
            passed = self.race(batch)
            self.assertLessEqual(len(passed), 2)
            self.assertTrue(any("harvest" in x["result"] for x in passed))
            self.assertIsNone(self.view("bob")["slots"][0])
            self.now += 86400
        self.assertEqual(self.view("bob")["harvests"]["carrot"], 6)

    def test_dog_only_one_roll_per_visitor_per_cycle(self):
        self.setup_open()
        self.opt("bob", "picking")
        with self.assertRaises(Reject):
            self.opt("bob", "guard")
        self.book.request("bob", dict(op="observe", ts=self.now, span=0, busy=0, events=[]))
        self.now += 3
        self.book.request(
            "bob",
            dict(
                op="observe",
                ts=self.now,
                span=3,
                busy=3,
                events=[secrets.token_hex(16) for _ in range(16)],
            ),
        )
        self.do("bob", "buy", item="pup")
        self.do("bob", "equip", item="pup")
        self.opt("bob", "guard")
        self.book.social.roll = Mock(side_effect=[0, 99])
        p = self.pick("alice", "bob")
        taken = self.race([("alice", p)] * 22)
        self.assertEqual(len(taken), 22)
        self.assertTrue(all(row["result"]["effect"] == "caught" for row in taken))
        self.assertEqual(self.book.social.roll.call_count, 1)
        self.now += 86400
        with self.assertRaises(Reject):
            self.book.request("alice", self.pick("alice", "bob"))
        self.assertFalse(self.card("alice", "bob")["baskets"])
        win = self.book.request("root", self.pick("root", "bob"))
        self.assertEqual(win["result"]["effect"], "pick")
        self.assertEqual(self.book.social.roll.call_count, 2)
        self.ripe("bob")
        with self.assertRaises(Reject):
            self.book.request("root", self.pick("root", "bob"))
        self.do("bob", "remove", item="pup")
        self.assertFalse(self.social("bob")["prefs"]["guard"])

    def test_bounded_inventory_and_mail(self):
        self.setup_open()
        self.opt("bob", "picking")
        for i in range(60):
            name = f"guest{i}"
            self.pulse(name)
            self.do(name, "start")
            self.opt(name)
            self.now += 1
            self.send(name, "bob")
        self.assertEqual(len(self.social("bob")["letters"]), MAIL_LIMIT)
        self.assertEqual(self.social("bob")["unread"], MAIL_LIMIT)
        self.assertEqual(
            self.book.db.execute("SELECT count(*) FROM letters WHERE owner='bob'").fetchone()[0],
            MAIL_LIMIT,
        )
        self.do("bob", "readall")
        self.assertEqual(self.social("bob")["unread"], 0)

    def test_forged_widgets_and_schemas(self):
        self.setup_open()
        gate = self.gate("alice", "bob")
        for q in (
            action("visit", target=gate, item="hello", owner="alice"),
            action("setting", option="quiet", on=1),
            action("gift", target=gate, item=None),
            action("seen", letter="1"),
            action("pick", target=gate, slot=False, cycle=token()),
            {"op": "porch", "target": gate, "uid": 0},
            {"op": "presence", "nonce": token(), "live": True},
        ):
            with self.assertRaises(Reject):
                validate(q)
        for q in (
            action("visit", item="command", target=gate),
            action("gift", item="dog", target=gate),
            action("gift", item="tea", target=self.gate("bob", "root")),
            action("visit", item="wave", target=self.view("bob")["tag"]),
        ):
            with self.assertRaises(Reject):
                self.book.request("alice", q)
        self.assertFalse(self.social("bob")["letters"])
        self.assertFalse(self.social("root")["letters"])
        self.assertFalse(self.gate("alice", "alice"))
        self.assertNotIn("neighborhood", self.view("alice"))

    def test_schema_one_upgrade(self):
        target = self.db.with_name("schema1.db")
        target.touch(mode=0o600)
        conn = sqlite3.connect(target)
        s = ledger.new_save(ledger.day_at(self.now))
        s.update(coins=93, started=True, home="loft", bag={"loft": 1})
        conn.executescript("""CREATE TABLE farms(owner TEXT PRIMARY KEY,tag TEXT NOT NULL UNIQUE,data BLOB NOT NULL);
        CREATE TABLE paid(owner TEXT,event TEXT,PRIMARY KEY(owner,event)) WITHOUT ROWID;
        CREATE TABLE receipts(owner TEXT,rid TEXT,digest BLOB,result BLOB,PRIMARY KEY(owner,rid)) WITHOUT ROWID;
        PRAGMA user_version=1;""")
        conn.execute("insert into farms values(?,?,?)", ("a", s["tag"], encode(s)))
        conn.commit()
        conn.close()
        db = Ledger(target, lambda: self.now)
        self.addCleanup(db.close)
        view = db.request("a", {"op": "view"})["farm"]
        self.assertEqual(view["coins"], 93)
        self.assertEqual(view["home"], "loft")
        self.assertFalse(view["social"]["prefs"]["enabled"])
        self.assertEqual(db.db.execute("PRAGMA user_version").fetchone()[0], ledger.SCHEMA)

    def test_local_town_off_withdraws_before_next_observation(self):
        self.setup_open()
        folder = self.db.parent
        flag = folder / "town-off"
        endpoint = folder / "door.sock"
        with game_service.GameServer(endpoint, self.book, lambda uid: ("bob", "bob")) as srv:
            thread = threading.Thread(target=srv.serve_forever, args=(0.01,))
            thread.start()
            link = game_link.Link(endpoint, flag)
            try:
                link.observe(
                    dict(
                        ts=self.now,
                        members=[],
                        town=dict(status="ready", neighbors=[{"name": "alice"}]),
                    )
                )
                link.pending.join()
                gate = self.gate("alice", "bob")
                self.assertTrue(gate)
                flag.touch()
                with self.assertRaises(Reject):
                    link.browser(action("visit", item="wave", target=self.gate("bob", "alice")))
                for _ in range(60):
                    if not self.gate("alice", "bob"):
                        break
                    time.sleep(0.025)
                self.assertFalse(self.gate("alice", "bob"))
                with self.assertRaises(Reject):
                    self.do("alice", "gift", item="tea", target=gate)
            finally:
                link.close()
                srv.shutdown()
                thread.join(1)
            self.assertFalse(thread.is_alive())
