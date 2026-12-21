"""Only fictional households. Race real SQLite transactions and fixed Beijing time."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from pathlib import Path
import secrets
import tempfile
import unittest

from ledger import Ledger, Reject, validate
from plaza import WORKS, calendar, festival


def ts(when):
    return int(
        datetime.fromisoformat(when).replace(tzinfo=timezone(timedelta(hours=8))).timestamp()
    )


def command(op, **kw):
    return dict(op=op, rid=secrets.token_hex(16), **kw)


class PlazaCase(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.now = ts("2026-12-18 12:05")
        self.people = ("alice", "bob", "clover", "root")
        self.restart()
        self.addCleanup(lambda: self.book.close())
        for owner in self.people:
            self.do(owner, "start")
            self.credit(owner)

    def restart(self):
        if hasattr(self, "book"):
            self.book.close()
        self.book = Ledger(self.home / "test.sqlite", lambda: self.now)
        self.book.social.monotonic = lambda: 0
        for owner in self.people:
            self.pulse(owner)

    def pulse(self, owner, live=True):
        return self.book.social.pulse(owner, owner, dict(op="presence", live=live, nonce="a" * 24))

    def do(self, owner, op, **kw):
        return self.book.request(owner, command(op, **kw))

    def credit(self, owner):
        self.book.request(owner, dict(op="observe", ts=self.now - 3, span=0, busy=0, events=[]))
        self.book.request(
            owner,
            dict(
                op="observe",
                ts=self.now,
                span=3,
                busy=3,
                events=[secrets.token_hex(16) for _ in range(40)],
            ),
        )

    def view(self, owner="alice"):
        return self.book.request(owner, dict(op="view"))["farm"]

    def test_last_piece_and_retry(self):
        for who in self.people:
            self.do(who, "supply", item="wood", count=10)
        self.do("alice", "donate", item="wood", site="bridge", count=5)
        self.assertEqual(self.view()["plaza"]["sites"]["bridge"]["phase"], 2)
        requests = [
            (self.people[i % 4], command("donate", site="bridge", item="wood", count=10))
            for i in range(64)
        ]

        def run(pair):
            try:
                return self.book.request(*pair)["result"]
            except Reject:
                return None

        with ThreadPoolExecutor(16) as workers:
            answers = list(workers.map(run, requests))
        self.assertEqual(sum(bool(a) for a in answers), 1)
        idx = next(i for i, a in enumerate(answers) if a)
        answer = answers[idx]
        self.assertEqual((answer["completed"], answer["donated"]), ("bridge", 1))
        winner = requests[idx][0]

        def total():
            return sum(self.view(w)["bag"]["wood"] for w in self.people)

        self.assertEqual(total(), 34)
        before = self.view(winner)
        self.restart()
        self.assertEqual(self.view(winner), before)
        self.assertEqual(run(requests[idx]), answer)
        self.assertEqual(total(), 34)
        self.assertEqual(self.view()["plaza"]["tree"]["growth"], 1 + int(winner != "alice"))
        self.assertEqual(self.view()["plaza"]["sites"]["bridge"]["percent"], 100)
        self.do("root", "play", site="bridge")
        with self.assertRaises(Reject):
            self.do("root", "play", site="bridge")
        with self.assertRaises(Reject):
            self.do("root", "play", site="ride")
        self.assertFalse(self.view()["plaza"]["sites"]["bridge"]["played"])

    def test_tending_per_household_and_privacy(self):
        for i in range(3):
            for owner in self.people:
                self.do(owner, "tend")
                with self.assertRaises(Reject):
                    self.do(owner, "tend")
                p = self.view(owner)["plaza"]
                for name in self.people:
                    self.assertNotIn(name, str(p))
            self.assertEqual(self.view()["plaza"]["tree"]["today"], 4)
            self.now += 86400
        self.assertEqual(
            self.view()["plaza"]["tree"], dict(stage=2, growth=12, next=30, today=0, watered=False)
        )
        self.do("bob", "tend")
        self.now -= 86400
        with self.assertRaises(Reject):
            self.do("alice", "tend")
        self.assertEqual(self.view()["plaza"]["tree"]["growth"], 13)

    def test_all_facilities(self):
        for site, (_, goal, reward) in WORKS.items():
            self.now += 86400
            self.credit("alice")
            for mat, remaining in goal.items():
                while remaining:
                    n = min(10, remaining)
                    if self.view()["coins"] < n * 6:
                        self.now += 86400
                        self.credit("alice")
                    self.do("alice", "supply", item=mat, count=n)
                    self.do("alice", "donate", site=site, item=mat, count=n)
                    remaining -= n
            self.assertEqual(self.view()["plaza"]["sites"][site]["phase"], 3)
            bag = self.view("clover")["bag"]
            self.do("clover", "play", site=site)
            self.assertEqual(self.view("clover")["bag"][reward], bag[reward] + 1)
        self.restart()
        self.assertTrue(all(x["finished"] for x in self.view("root")["plaza"]["sites"].values()))

    def test_pause_unknown_overflow_and_unavailable(self):
        for x in (0, 11, True, "1", -1, None):
            with self.assertRaises(Reject):
                validate(command("supply", item="wood", count=x))
        for params in [
            dict(site="bridge", item="stone"),
            dict(site="x", item="wood"),
            dict(site="cafe", item="stone"),
        ]:
            with self.assertRaises(Reject):
                self.do("alice", "donate", **params, count=3)
        self.assertEqual(self.view()["coins"], 240)
        self.assertEqual(self.view()["plaza"]["tree"]["growth"], 0)
        self.pulse("alice", False)
        self.assertIsNone(self.view()["plaza"])
        with self.assertRaises(Reject):
            self.do("alice", "tend")
        self.pulse("alice")
        self.book.social.monotonic = lambda: 20
        with self.assertRaises(Reject):
            self.do("alice", "supply", item="wood", count=1)
        self.assertIsNone(self.view()["plaza"])
        self.assertEqual(self.view()["coins"], 240)

    def test_events_timing_no_catchup(self):
        events = self.view()["plaza"]["events"]
        self.assertEqual(events, self.view("bob")["plaza"]["events"])
        for e in events:
            self.now = e["start"] - 1
            with self.assertRaises(Reject):
                self.do("alice", "event", code=e["code"])
            self.now += 1
            self.assertEqual(
                self.do("alice", "event", code=e["code"])["result"]["event"], e["kind"]
            )
            with self.assertRaises(Reject):
                self.do("alice", "event", code=e["code"])
            self.now = e["end"] - 1
            self.do("root", "event", code=e["code"])
            self.now += 1
            with self.assertRaises(Reject):
                self.do("bob", "event", code=e["code"])
        self.assertEqual(self.view()["coins"], 230)
        self.assertEqual(self.view("bob")["coins"], 240)
        self.restart()
        self.assertTrue(all(e["claimed"] for e in self.view()["plaza"]["events"]))
        self.now = ts("2026-12-22 00:00")
        code = self.view()["plaza"]["events"][0]["code"]
        self.do("alice", "event", code=code)
        self.now = ts("2026-12-25 23:59")
        with self.assertRaises(Reject):
            self.do("alice", "event", code=code)
        self.do("clover", "event", code=code)
        self.now = ts("2026-12-27 00:00")
        with self.assertRaises(Reject):
            self.do("root", "event", code=code)

    def test_chinese_calendar_boundaries(self):
        self.assertTrue(festival(datetime.fromisoformat("2027-02-06").date()))
        for y, start, finish in [
            (2026, "02-16", "03-04"),
            (2027, "02-05", "02-21"),
            (2030, "02-02", "02-18"),
        ]:
            t = ts(f"{y}-{start} 00:00")
            e = calendar(t)[0]
            self.assertNotEqual(calendar(t - 1)[0]["kind"], "spring")
            self.assertEqual(
                (e["kind"], e["start"], e["end"]), ("spring", t, ts(f"{y}-{finish} 00:00"))
            )
            self.assertEqual(e["code"], calendar(t + 86400)[0]["code"])
            self.assertEqual(e["code"], calendar(e["end"] - 1)[0]["code"])
            self.assertNotEqual(e["code"], calendar(e["end"])[0]["code"])
