"""No real agent activity, users, production sockets, files or ports."""

from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import game_link as link
import game_service as game
from ledger import Ledger, DAY_CAP, TURN_REWARD, Reject, validate
import observe
import server
from town import encode


def cmd(op, **values):
    return dict(op=op, rid=secrets.token_hex(16), **values)


def person(i, state="work", **values):
    m = dict(
        id=str(i),
        name="PRIVATE",
        state=state,
        kind="Codex",
        title="PRIVATE",
        project="PRIVATE",
        action="本轮完成" if state == "idle" else "处理中",
        round="t" + str(i),
        cmd="PRIVATE",
        events=["PRIVATE"],
        pid=88888,
    )
    m.update(values)
    return m


def state(ts, members, warnings=None):
    return dict(
        ts=ts, members=members, warnings=warnings or [], town={"status": "ready", "neighbors": []}
    )


class Economy(unittest.TestCase):
    def setUp(self):
        self.folder = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(self.folder) / "game.db"
        self.now = 1_797_514_200
        self.db = Ledger(self.path, lambda: self.now)
        self.addCleanup(lambda: self.db.close())
        self.samples = link.Samples()
        self.a = "alice"
        self.b = "bob"

    def restart(self):
        self.db.close()
        self.db = Ledger(self.path, lambda: self.now)

    def view(self, actor=None):
        return self.db.request(actor or self.a, {"op": "view"})["farm"]

    def do(self, op, **args):
        return self.db.request(self.a, cmd(op, **args))["farm"]

    def tick(self, members, seconds=3, errors=None):
        self.now += seconds
        packet = self.samples.project(state(self.now, members, errors))
        self.db.request(self.a, packet)
        return packet

    def grant_turns(self, count):
        self.tick([person(i) for i in range(count)])
        return self.tick([person(i, "idle", confirmed=self.now + 2) for i in range(count)])

    def test_first_visit_and_five_stages(self):
        self.assertFalse(self.view()["started"])
        first = self.do("start")
        with self.assertRaises(Reject):
            self.do("start")
        self.assertEqual(first["slots"][0]["stage"], "ripe")
        farm = self.do("harvest", slot=0, cycle=first["slots"][0]["cycle"])
        self.assertGreaterEqual(farm["coins"], 20)
        self.do("buy", item="lamp")
        self.do("place", item="lamp", anchor="bridge")
        self.do("plant", item="carrot", slot=1)
        self.do("plant", item="tomato", slot=2)
        self.do("plant", item="sun", slot=0)
        initial = self.view()
        self.assertEqual(initial["slots"][1]["stage"], "seed")
        busy = [person(i) for i in range(75)] + [
            person(100 + i, "job", kind="计算") for i in range(89)
        ]
        self.tick(busy)
        for i in range(40):
            self.tick(busy)
            if i == 3:
                self.assertEqual(self.view()["slots"][1]["stage"], "sprout")
            if i == 23:
                self.assertEqual(self.view()["slots"][1]["stage"], "green")
        farm = self.view()
        self.assertEqual(farm["slots"][1]["stage"], "ripe")
        self.assertEqual([p["seconds"] for p in farm["slots"]], [120] * 3)
        self.assertEqual(farm["coins"], initial["coins"])
        self.do("harvest", slot=1, cycle=farm["slots"][1]["cycle"])
        before = self.view()
        self.restart()
        self.assertEqual(self.view(), before)
        self.assertIsNone(before["slots"][1])
        self.assertEqual(before["harvests"], {"carrot": 2})
        self.assertEqual(before["decor"], {"lamp": "bridge"})
        self.assertEqual(self.view(self.b)["coins"], 0)
        self.assertNotEqual(self.view(self.b)["tag"], farm["tag"])

    def test_only_verified_adjacent_increments(self):
        self.do("start")
        self.do("plant", slot=1, item="sun")
        self.tick([person(1, "idle", confirmed=self.now)])
        for status in ("error", "wait", "unknown", "idle", "job"):
            self.tick([person(1)])
            self.tick([person(1, status)])
        self.tick([person(1)])
        self.tick([])
        self.tick([person(2)])
        self.tick([person(2, "idle", confirmed=self.now + 1, round="changed")])
        self.tick([person(3)])
        self.tick([person(3, "idle", confirmed=self.now + 2)], 42)
        self.tick([person(4)])
        self.tick([person(4, "idle", confirmed=self.now + 1)], 3, ["partial"])
        self.tick([person(5)])
        self.tick([person(5, "idle", confirmed=self.now + 1, action="本轮已停")])
        self.assertEqual(self.view()["coins"], 0)
        self.assertEqual(self.view()["slots"][1]["seconds"], 0)
        self.tick([person(6)])
        reward = self.tick([person(6, "idle", confirmed=self.now + 2)])
        self.assertEqual(self.view()["coins"], TURN_REWARD)
        self.assertEqual(self.view()["slots"][1]["seconds"], 2)
        self.assertNotIn("PRIVATE", json.dumps(reward))
        self.assertNotIn("88888", json.dumps(reward))
        self.assertEqual(set(reward), {"op", "ts", "busy", "span", "events"})
        self.assertEqual(len(reward["events"][0]), 32)
        self.db.request(self.a, reward)
        self.restart()
        self.db.request(self.a, reward)
        self.tick([person(6)])
        self.tick([person(6, "idle", confirmed=self.now + 2)])
        self.assertEqual(self.view()["coins"], TURN_REWARD)
        self.samples = link.Samples()
        self.assertEqual(self.tick([person(7, "idle", confirmed=self.now + 2)])["events"], [])
        self.tick([person(9, "work", kind="Claude", round=None)])
        self.tick([person(9, "idle", kind="Claude", confirmed=self.now + 1)])
        self.assertEqual(self.view()["coins"], 2 * TURN_REWARD)
        self.assertNotIn(b"PRIVATE", self.path.read_bytes())

    def test_claude_durations_not_proof(self):
        f = Path(self.folder) / "log"
        for message, allowed in [
            (dict(type="system", subtype="turn_duration"), False),
            (
                dict(type="assistant", message={"stop_reason": "end_turn"}, isApiErrorMessage=True),
                False,
            ),
            (dict(type="assistant", message={"stop_reason": "end_turn"}), True),
        ]:
            f.write_text(json.dumps(dict(message, timestamp=self.now, uuid="private-session")))
            event = observe.tail_events(f, f.stat(), proof=True)
            self.assertEqual(bool(event[2]), allowed)
            self.assertNotIn("private-session", str(event))

    def test_midnight_daily_cap_rollbacks_and_long_days(self):
        self.do("start")
        self.now = ((self.now + 28800) // 86400 + 1) * 86400 - 28800 - 150
        self.grant_turns(500)
        self.assertEqual(self.view()["earned"], DAY_CAP)
        self.do("daily")
        self.do("plant", slot=1, item="carrot")
        self.do("water")
        with self.assertRaises(Reject):
            self.do("water")
        self.do("harvest", slot=0, cycle=self.view()["slots"][0]["cycle"])
        self.assertEqual(self.view()["coins"], DAY_CAP)
        self.now += 160
        self.tick([person(9)])
        self.tick([person(9, "idle", round="new", confirmed=self.now + 1)])
        self.assertFalse(self.view()["bonus"])
        self.assertEqual(self.view()["earned"], 0)
        self.grant_turns(1)
        self.assertEqual(self.view()["earned"], 0)
        self.do("daily")
        self.now -= 60
        self.grant_turns(90)
        self.assertEqual(self.view()["earned"], 0)
        with self.assertRaises(Reject):
            self.do("daily")
        self.now += 100
        self.tick([person(701)])
        self.tick([person(701, "idle", confirmed=self.now + 2)])
        self.assertEqual(self.view()["earned"], TURN_REWARD)
        # 24 hours of 12-second aggregate reports. No real CPU/GPU load is generated.
        for i in range(7200):
            self.now += 12
            self.db.request(self.a, dict(op="observe", ts=self.now, span=12, busy=12, events=[]))
        self.assertEqual(self.view()["slots"][1]["stage"], "ripe")
        self.assertLessEqual(self.view()["coins"], DAY_CAP + TURN_REWARD)

    def test_transaction_dedupe_and_conflicts(self):
        cycle = self.do("start")["slots"][0]["cycle"]
        claim = cmd("harvest", cycle=cycle, slot=0)
        with ThreadPoolExecutor(12) as pool:
            copies = list(pool.map(lambda _: self.db.request(self.a, claim), range(40)))
        self.assertTrue(all(row == copies[0] for row in copies))
        self.assertEqual(self.view()["coins"], 24)
        self.restart()
        self.assertEqual(self.db.request(self.a, claim)["result"], copies[0]["result"])
        with self.assertRaises(Reject):
            self.db.request(self.a, dict(claim, slot=1))

        def buy(_):
            try:
                self.do("buy", item="lamp")
                return True
            except Reject:
                return False

        with ThreadPoolExecutor(12) as pool:
            self.assertEqual(sum(pool.map(buy, range(40))), 1)
        self.assertEqual(self.view()["coins"], 4)
        before = self.view()
        for q in [
            cmd("buy", item="hat"),
            cmd("place", item="lamp", anchor="road"),
            cmd("harvest", slot=0, cycle=cycle),
            cmd("dress", item="crown", friend="a" * 32),
            cmd("equip", item="pup"),
        ]:
            with self.assertRaises(Reject):
                self.db.request(self.a, q)
        self.assertEqual(self.view(), before)

    def test_bonds_decor_and_outfit(self):
        self.do("start")
        self.grant_turns(45)
        friend = "d" * 32
        with self.assertRaises(Reject):
            self.do("buy", item="crown")
        self.do("bond", values={friend: 12})
        self.do("bond", values={friend: 5})
        self.do("buy", item="crown")
        self.do("dress", item="crown", friend=friend)
        self.do("buy", item="pup")
        self.do("equip", item="pup")
        self.do("buy", item="loft")
        self.do("equip", item="loft")
        self.do("buy", item="lamp")
        self.do("place", item="lamp", anchor="mill")
        self.do("place", item="lamp", anchor="grove")
        self.restart()
        self.assertEqual(self.view()["decor"], {"lamp": "grove"})
        self.assertEqual(self.view()["outfits"], {friend: "crown"})
        self.assertEqual(self.view()["pet"], "pup")
        self.assertEqual(self.view()["home"], "loft")
        self.do("remove", item="lamp")
        farm = self.do("reset")
        self.assertEqual(
            (farm["outfits"], farm["decor"], farm["pet"], farm["home"]), ({}, {}, "", "")
        )
        self.assertEqual(farm["bag"]["lamp"], 1)
        self.assertEqual(farm["bonds"][friend], 12)

    def test_invalid_shapes_and_protected_storage(self):
        for obj in [
            None,
            [],
            {},
            cmd("harvest", slot=True, cycle="a" * 24),
            cmd("buy", item="pup", uid=0),
            cmd("view"),
            cmd("plant", slot=0, item=["a"]),
            cmd("bond", values={"a" * 32: -1}),
            cmd("bond", values={"a" * 32: True}),
            cmd("observe", busy=10, ts=100),
            cmd("dress", item="hat", friend="username"),
        ]:
            with self.assertRaises(Reject):
                validate(obj)
        p = self.path.with_name("alias")
        p.symlink_to(self.path)
        with self.assertRaises(PermissionError):
            Ledger(p)
        new = self.path.with_name("new")
        new.touch(mode=0o600)
        db = sqlite3.connect(new)
        db.execute("PRAGMA user_version=999")
        db.close()
        with self.assertRaises(RuntimeError):
            Ledger(new)


class LocalTransport(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = Ledger(self.base / "ledger.db")
        self.addCleanup(self.store.close)
        self.sock = self.base / "g"

        def identity(uid):
            if uid != os.getuid():
                raise PermissionError()
            return "test", "alice"

        uds = self.enterContext(game.GameServer(self.sock, self.store, identity))
        self.thread(uds)
        self.client = link.Link(self.sock)
        self.addCleanup(self.client.close)
        self.http = self.enterContext(server.Farm(("127.0.0.1", 0), server.Handler))
        self.http.game = self.client
        self.port = self.http.server_port
        self.thread(self.http)
        snap = state(int(time.time()), [person(1)])
        self.client.observe(snap)
        self.client.pending.join()
        self.http.current = time.monotonic(), encode(snap)
        self.friend = snap["members"][0]["friend"]

    def thread(self, s):
        t = threading.Thread(target=s.serve_forever, args=(0.01,), daemon=True)
        t.start()
        self.addCleanup(t.join, 1)
        self.addCleanup(s.shutdown)

    def request(self, q=None, change=None, route="/api/game"):
        c = HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            h = {"Sec-Fetch-Site": "same-origin", "X-Farm-Key": self.client.key}
            if q is not None:
                h.update(
                    {"Origin": f"http://127.0.0.1:{self.port}", "Content-Type": "application/json"}
                )
            for k, v in (change or {}).items():
                if v is None:
                    h.pop(k, None)
                else:
                    h[k] = v
            c.request(
                "POST" if q is not None else "GET",
                route,
                q if type(q) is bytes else encode(q) if q is not None else None,
                h,
            )
            response = c.getresponse()
            return response.status, response.read()
        finally:
            c.close()

    def test_headers_origin_credential_and_allowed_actions(self):
        for h in [
            {"Origin": None},
            {"Origin": "http://localhost:1"},
            {"X-Farm-Key": "bad"},
            {"X-Farm-Key": None},
            {"Sec-Fetch-Site": "cross-site"},
            {"Sec-Fetch-Site": None},
            {"Host": "outside"},
            {"Content-Type": "text/plain"},
            {"X-Forwarded-For": "1"},
        ]:
            self.assertEqual(self.request(cmd("start"), h)[0], 403)
        for invalid in [
            {"op": "observe", "events": [], "busy": 3, "span": 3, "ts": int(time.time())},
            cmd("start", actor="root"),
            cmd("start", owner="bob"),
            b'{"op":"start","op":"buy"}',
            b"x" * 16385,
            cmd("bond", values={"a" * 32: 88}),
        ]:
            self.assertEqual(self.request(invalid)[0], 400)
        self.assertEqual(self.request(route="/api/game?owner=0")[0], 403)
        self.assertFalse(json.loads(self.request()[1])["farm"]["started"])
        self.assertTrue(json.loads(self.request(cmd("start"))[1])["farm"]["started"])
        self.assertEqual(self.request(cmd("start"))[0], 409)
        self.assertEqual(self.request(cmd("bond", values={self.friend: 3}))[0], 200)
        self.assertEqual(self.request()[0], 200)
        with patch("server.client_is_owner", return_value=False):
            self.assertEqual(self.request(cmd("daily"))[0], 403)

    def test_kernel_credentials_and_outage(self):
        with patch("game_service.peer_uid", return_value=os.getuid() + 1):
            self.assertFalse(link.exchange(self.sock, cmd("start"))["ok"])
        self.assertFalse(self.store.request("alice", {"op": "view"})["farm"]["started"])
        self.assertFalse(link.exchange(self.sock, cmd("buy", user="root", item="hat"))["ok"])
        self.client.path = self.base / "offline"
        self.assertEqual(self.request()[0], 503)
        self.assertEqual(self.request(cmd("start"))[0], 503)
        self.assertEqual(self.request(route="/api/snapshot")[0], 200)
        self.client.path = self.sock
        self.assertEqual(self.request()[0], 200)
        self.assertFalse(self.store.request("alice", {"op": "view"})["farm"]["started"])
        self.http.current = None
        self.assertEqual(self.request(cmd("start"))[0], 503)

    def test_burst_waits_for_capacity_and_releases_after_submission_failure(self):
        # Replace only the admission counter so this regression stays small and deterministic.
        slots = threading.BoundedSemaphore(1)
        assert slots.acquire(blocking=False)
        with (
            game.GameServer(self.base / "unused", self.store) as service,
            ThreadPoolExecutor(1) as pending,
        ):
            service.slots = slots
            waiting = threading.Event()

            def submit():
                waiting.set()
                return service.verify_request(None, None)

            attempt = pending.submit(submit)
            self.assertTrue(waiting.wait(timeout=1))
            with self.assertRaises(TimeoutError):
                attempt.result(timeout=0.025)
            slots.release()
            self.assertTrue(attempt.result(timeout=1))
            with patch.object(service.pool, "submit", side_effect=RuntimeError("closing")):
                with self.assertRaises(RuntimeError):
                    service.process_request(None, None)
            self.assertTrue(slots.acquire(blocking=False))
            slots.release()
        self.assertTrue(link.exchange(self.sock, {"op": "view"})["ok"])

    def test_rate_limits(self):
        r = game.Rate()
        self.assertTrue(all(r.accept(7, 1) for _ in range(25)))
        self.assertFalse(r.accept(7, 1))
        self.assertTrue(r.accept(8, 1))
        self.assertTrue(r.accept(7, 3))
        for _ in range(20):
            self.client.limit()
        self.assertEqual(self.request()[0], 429)

    def test_retired_partners_not_on_screen_or_over_packet_budget(self):
        with self.store.atomic():
            save, _ = self.store.load("alice", int(time.time()) // 86400)
            history = [f"{i:032x}" for i in range(6200)]
            save["bonds"] = dict.fromkeys(history, 15)
            save["outfits"] = dict.fromkeys(history, "winter")
            save["bonds"][self.friend] = 12
            save["outfits"][self.friend] = "crown"
            self.store.save("alice", save)
        raw = link.exchange(self.sock, dict(op="view"))
        self.assertGreater(len(encode(raw)), link.REPLY_BLOCK * 3)
        self.assertEqual(len(raw["farm"]["bonds"]), 6201)
        code, body = self.request(cmd("start"))
        self.assertEqual(code, 200)
        farm = json.loads(body)["farm"]
        self.assertEqual(farm["bonds"], {self.friend: 12})
        self.assertEqual(farm["outfits"], {self.friend: "crown"})
        self.assertNotIn(history[10].encode(), body)
        self.assertLess(len(encode(farm)), 16000)
        self.client.observe(state(int(time.time()), [person(1)]))
        self.client.pending.join()
        self.assertEqual(self.client.appearance(int(time.time()))["wear"][self.friend], 3)

    def test_incomplete_transport_and_feature_switches(self):
        from unittest.mock import Mock

        block = b"\0" + encode({"ok": True}).ljust(link.REPLY_BLOCK, b" ")
        for chunks in ([b"\0abc"], [block, b""], [block + b"?"]):
            sock = Mock()
            sock.recv.side_effect = chunks
            with self.assertRaises(Reject):
                link.read_reply(sock)
        self.store.neighbors = False
        self.assertEqual(self.request(cmd("start"))[0], 200)
        state = json.loads(self.request()[1])["farm"]
        self.assertIsNone(state["social"])
        self.assertIsNotNone(state["plaza"])
        self.assertEqual(self.request(cmd("setting", option="enabled", on=True))[0], 409)
        self.assertEqual(self.request(cmd("tend"))[0], 200)
        self.store.neighbors, self.store.square = True, False
        self.assertIsNone(json.loads(self.request()[1])["farm"]["plaza"])
        self.assertEqual(self.request(cmd("setting", option="enabled", on=True))[0], 200)
        self.assertEqual(self.request(cmd("tend"))[0], 409)
        self.assertEqual(self.request(route="/api/snapshot")[0], 200)

    def test_game_uses_the_enrolled_login_name_as_well_as_uid(self):
        user = SimpleNamespace(pw_name="alice", pw_dir=str(self.base))
        uid = os.getuid()
        with (
            patch.object(game, "is_root_viewer", return_value=False),
            patch.object(game, "login_name", return_value="alice"),
            patch.object(game.pwd, "getpwuid", return_value=user),
        ):
            name, key = game.identify(uid, accounts={uid: "alice"})
            self.assertEqual(name, "alice")
            self.assertEqual(key, game.incarnation("alice", uid, str(self.base)))
            for users in ({}, {uid: "past"}, {uid + 1: "alice"}):
                with self.assertRaises(PermissionError):
                    game.identify(uid, accounts=users)
            user.pw_name = "bob"
            with self.assertRaises(PermissionError):
                game.identify(uid, accounts={uid: "alice"})

    def test_response_keys_and_completion_markers_never_enter_the_body(self):
        sample = state(int(time.time()), [person(1, confirmed=12345, round="turn-marker")])
        self.http.reels = SimpleNamespace(key="camera-marker", observe=lambda *_: None)
        server.capture(self.http, sample)
        self.client.pending.join()
        c = HTTPConnection("127.0.0.1", self.port, timeout=3)
        self.addCleanup(c.close)
        for headers, keys in (
            ({}, False),
            ({"X-Farm-UI": "1"}, False),
            ({"Sec-Fetch-Site": "same-origin"}, False),
            ({"Sec-Fetch-Site": "same-origin", "X-Farm-UI": "1"}, True),
        ):
            c.request("GET", "/api/snapshot", headers=headers)
            response = c.getresponse()
            self.assertEqual(response.status, 200)
            self.assertEqual(response.getheader("X-Farm-Key"), self.client.key if keys else None)
            self.assertEqual(response.getheader("X-Reel-Key"), "camera-marker" if keys else None)
            body = response.read()
            for marker in (b"turn-marker", b"camera-marker", self.client.key.encode()):
                self.assertNotIn(marker, body)
            member = json.loads(body)["members"][0]
            self.assertNotIn("confirmed", member)
            self.assertNotIn("round", member)

    def test_reuse_and_root_view(self):
        old = game.incarnation("old", os.getuid(), str(self.base))
        new = game.incarnation("new", os.getuid(), str(self.base))
        self.assertNotEqual(old, new)
        with tempfile.TemporaryDirectory() as another:
            self.assertNotEqual(new, game.incarnation("new", os.getuid(), another))
        with self.assertRaises(PermissionError):
            game.identify(0)
        with patch("game_service.is_root_viewer", return_value=True):
            with self.assertRaises(PermissionError):
                game.identify(65000)
            with self.assertRaises(PermissionError):
                game.identify(65000, accounts={1200: "alice"}, include_root=True)
            self.assertEqual(game.identify(65000, include_root=True)[0], "root")
