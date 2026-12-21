"""Synthetic frame privacy, damaged records, retention, controls and HTTP identity."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import ledger
import reels
import server
from town import encode


def start(day):
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone(timedelta(hours=8))).timestamp())


def crowd(n=100, job=89):
    return [
        dict(
            id="HIDDEN_UID_" + str(i),
            project="HIDDEN_PROJECT_" + str(i % 5),
            name="HIDDEN_NICK-" + str(i + 1),
            title="HIDDEN_TASK",
            cmd="HIDDEN_CMD",
            friend="HIDDEN_FRIEND" + str(i),
            pid=7777777,
            events=["HIDDEN_EVENT"],
            state="job" if i >= n else ("wait", "work", "idle")[i % 3],
            kind="Codex",
        )
        for i in range(n + job)
    ]


class Reels(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.now = start("2026-12-18")
        self.restart()
        self.addCleanup(lambda: self.r.close())

    def restart(self):
        if hasattr(self, "r"):
            self.r.close()
        self.r = reels.Recorder(self.root, lambda: self.now)

    def scene(self, members=None):
        return dict(
            ts=self.now,
            members=crowd() if members is None else members,
            town={"neighbors": ["HIDDEN_NEIGHBOR"]},
            resources={"gpu": 7777777},
            weather=dict(cpu="wind", secret="HIDDEN_SKY"),
            user="HIDDEN_ACTOR",
        )

    def capture(self, members=None, look=None):
        self.r.observe(self.scene(members), look)
        self.r.pending.join()

    def read(self, day=""):
        return self.r.browser(dict(op="view"), day)

    def test_whitelist_anonymous_and_overflow(self):
        self.capture(
            crowd(130, 500),
            dict(
                home=[1, 2, 4, 2, 0, 0],
                beds=[1, 8, 12],
                wear={"HIDDEN_FRIEND0": 4},
                letters=["HIDDEN_MAIL"],
            ),
        )
        value = self.read()
        raw = (self.root / "reels" / "day-2026-12-18.af3").read_bytes()
        for token in (
            b"HIDDEN",
            b"7777777",
            b"user",
            b"neighbor",
            b"uid",
            b"project",
            b"cmd",
            b"friend",
            b"pid",
            b"title",
            b"event",
        ):
            self.assertNotIn(token, raw + encode(value))
        f = value["frames"][0]
        self.assertEqual(f["counts"], [43, 44, 43, 500])
        self.assertEqual(sum(f["jobs"]), 500)
        self.assertEqual(len(f["actors"]), reels.MAX_ACTORS)
        self.assertEqual(f["actors"][0], [1, 0, 1, 0, 4])
        self.assertEqual(f["beds"], [1, 8, 12])
        self.assertEqual(f["sky"], 2)
        self.assertEqual(len(raw), reels.RECORD)
        for fake in [
            dict(f, extra=1),
            dict(f, sky="HIDDEN"),
            dict(f, actors=[[1, 1, 1, 1, True]]),
            dict(f, actors=[[1, 0, 0, 0, 1]] * 2),
            dict(f, home=[0] * 7),
            dict(f, beds=[0, -1, 7]),
        ]:
            self.assertFalse(reels.safe(fake))
            with self.assertRaises(ValueError):
                reels.pack(fake)
        self.assertIsNone(reels.unpack(raw[:-1]))
        self.assertIsNone(reels.unpack(raw[:32] + b"x" + raw[33:]))
        self.assertEqual(reels.unpack(raw), f)
        self.now += 60
        self.capture([])
        self.assertEqual(self.read()["frames"][0]["counts"], [0] * 4)
        self.assertEqual(len(self.read()["frames"]), 1)

    def test_reused_uid_does_not_inherit_a_reel_or_recording_preference(self):
        with patch("game_service.incarnation", return_value="a" * 64):
            first = reels.start(self.root, personal=True)
            first.observe({"members": crowd(4, 3), "ts": int(time.time())})
            first.pending.join()
            first.browser(dict(op="record", on=False, revision=0))
            first.close()
        with patch("game_service.incarnation", return_value="b" * 64):
            other = reels.start(self.root, personal=True)
            self.addCleanup(other.close)
            response = other.browser(dict(op="view"))
            self.assertEqual(response["frames"], {})
            self.assertTrue(response["on"])
        with patch("game_service.incarnation", return_value="a" * 64):
            again = reels.start(self.root, personal=True)
            self.addCleanup(again.close)
            response = again.browser(dict(op="view"))
            self.assertFalse(response["on"])
            self.assertEqual(len(response["frames"]), 1)
            self.assertNotIn("a" * 64, json.dumps(response))
        with patch("game_service.incarnation", side_effect=PermissionError):
            self.assertIsNone(reels.start(self.root, personal=True))

    def test_midnight_observed_empty_missing_and_expiry(self):
        self.now += 86399
        s = self.scene([])
        self.now += 1
        self.r.observe(s)
        self.r.pending.join()
        self.capture([])
        old = self.read("2026-12-18")["frames"]
        self.assertEqual(list(old), [287])
        self.assertEqual(self.read()["frames"][0]["actors"], [])
        self.now += 300
        self.r.observe(dict(self.scene(), warnings=["unavailable"]))
        self.now += 300
        self.capture()
        self.assertEqual(list(self.read()["frames"]), [0, 2])
        for i in range(8):
            self.now += 86400
            self.capture()
        files = list((self.root / "reels").glob("*.af3"))
        self.assertEqual(len(files), 7)
        self.assertLessEqual(sum(f.stat().st_size for f in files), self.read()["capacity"])
        self.assertEqual(len(self.read()["days"]), 7)
        with self.assertRaises(ledger.Reject):
            self.read("2026-12-18")
        self.now -= 86400 * 20
        self.capture([])
        self.assertEqual(len(list((self.root / "reels").glob("*.af3"))), 7)
        self.now += 86400 * 20
        self.restart()
        self.assertEqual(list(self.read()["frames"]), [2])

    def test_off_persist_cas_and_queued(self):
        self.capture()
        off = dict(op="record", revision=0, on=False)
        with self.r.lock:
            self.now += 300
            self.r.observe(self.scene([]))
            self.assertFalse(self.r.browser(off)["on"])
        self.r.pending.join()
        self.restart()
        self.capture()
        self.assertFalse(self.r.browser(off)["on"])
        self.assertEqual(list(self.read()["frames"]), [0])
        for q in (
            dict(off, owner="root"),
            dict(off, on=1),
            dict(off, on=True),
            dict(off, revision=True),
        ):
            with self.assertRaises(ledger.Reject):
                self.r.browser(q)
        self.r.browser(dict(off, on=True, revision=1))
        with self.assertRaises(ledger.Reject):
            self.r.browser(off)
        self.now += 300
        self.capture()
        self.assertEqual(list(self.read()["frames"]), [0, 2])

    def test_full_day_file_and_parallel_reads(self):
        for slot in range(288):
            if slot:
                self.now += 300
            self.capture(crowd(11, 89))
        self.assertEqual(len(self.read()["frames"]), 288)
        self.assertEqual(next((self.root / "reels").glob("*.af3")).stat().st_size, reels.LIMIT)
        with ThreadPoolExecutor(8) as pool:
            self.assertEqual(
                list(pool.map(lambda _: len(self.read()["frames"]), range(12))), [288] * 12
            )

    def test_symlink_and_faults(self):
        other = self.root / "other"
        other.mkdir(mode=0o700)
        (other / "reels").symlink_to(self.root / "reels")
        self.assertIsNone(reels.start(other))
        path = self.root / "reels" / "day-2026-12-18.af3"
        guard = self.root / "unrelated"
        guard.write_bytes(b"unrelated")
        path.symlink_to(guard)
        self.capture()
        self.assertTrue(self.r.error)
        with self.assertRaises(OSError):
            self.read()
        self.assertEqual(guard.read_bytes(), b"unrelated")
        path.unlink()
        os.link(guard, path)
        self.capture()
        self.assertEqual(guard.read_bytes(), b"unrelated")
        path.unlink()
        self.capture()
        self.assertFalse(self.read()["problem"])
        self.assertEqual(guard.read_bytes(), b"unrelated")

    def test_requests_and_permission(self):
        self.capture()
        farm = self.enterContext(server.Farm(("127.0.0.1", 0), server.Handler))
        farm.reels = self.r
        farm.current = time.monotonic(), b"{}"
        port = farm.server_port
        worker = threading.Thread(target=farm.serve_forever, args=(0.01,), daemon=True)
        worker.start()
        self.addCleanup(worker.join, 1)
        self.addCleanup(farm.shutdown)
        host = f"127.0.0.1:{port}"

        def get(path="/api/reels", q=None, **change):
            h = {
                "Sec-Fetch-Site": "same-origin",
                "X-Farm-Key": self.r.key,
                "Content-Type": "application/json",
                "Origin": "http://" + host,
                **change,
            }
            c = HTTPConnection("127.0.0.1", port, timeout=2)
            try:
                c.request("POST" if q else "GET", path, encode(q) if q else None, h)
                r = c.getresponse()
                return r.status, r.read()
            finally:
                c.close()

        self.assertEqual(get()[0], 200)
        self.assertEqual(get("/api/reels/2026-12-18")[0], 200)
        self.assertEqual(get("/api/reels/2026-12-10")[0], 400)
        self.assertGreaterEqual(get("/api/reels?uid=0")[0], 400)
        self.assertGreaterEqual(get("/api/reels/../hidden")[0], 400)
        off = dict(op="record", on=False, revision=0)
        for bad in [
            {"Origin": "http://localhost:11"},
            {"X-Farm-Key": "stale"},
            {"Sec-Fetch-Site": "cross-site"},
            {"X-Forwarded-For": "1"},
        ]:
            self.assertEqual(get(q=off, **bad)[0], 403)
        with patch("server.client_is_owner", return_value=False):
            self.assertEqual(get()[0], 403)
        self.assertEqual(get(q=dict(off, target="bob"))[0], 400)
        self.assertTrue(json.loads(get()[1])["on"])
        self.assertFalse(json.loads(get(q=off)[1])["on"])
        self.assertEqual(get("/api/snapshot")[0], 200)
