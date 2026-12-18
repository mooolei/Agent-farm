"""Isolation, lifecycle and wire tests. Other accounts exist only as in-memory IDs."""

import contextlib
import io
import json
import os
import socket
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import observe
import registry
import server
import town

UID = os.getuid()
A, B, C = UID, 421001, 421002
NAMES = {A: "绿茶", B: "柠檬", C: "荔枝"}
ONLINE = dict(phase="online", work=1, idle=3, wait=2, job=89)
HOSTED = {**ONLINE, "phase": "hosted"}


class Presence(unittest.TestCase):
    def test_active_sessions_and_background(self):
        p = town.Presence()
        idle = [{"state": k} for k in ("wait", "idle", "error", "unknown")]
        self.assertEqual(p.update(False, idle, 1), town.WITHDRAW)
        self.assertEqual(p.update(True, [], 2)["phase"], "online")
        self.assertEqual(
            p.update(True, idle, 10), dict(phase="online", work=0, wait=1, idle=1, job=0)
        )
        for state in ("work", "job"):
            self.assertEqual(p.update(False, [{"state": state}], 300)["phase"], "hosted")
        self.assertEqual(p.update(False, idle, 301)["phase"], "hosted")
        self.assertEqual(p.update(False, idle, 330)["phase"], "hosted")
        self.assertEqual(p.update(False, idle, 331), town.WITHDRAW)
        self.assertEqual(p.update(True, idle, 332)["phase"], "online")
        self.assertEqual(p.update(None, [{"state": "work"}], 333), town.WITHDRAW)

    def test_reconnect_resets_grace(self):
        p = town.Presence()
        p.update(True, [], 1)
        p.update(False, [], 2)
        p.update(True, [], 20)
        self.assertEqual(p.update(False, [], 40)["phase"], "hosted")
        self.assertEqual(p.update(False, [], 70), town.WITHDRAW)

    def test_common_services_never_keep_town_awake(self):
        cwd = str(observe.HOME / "projects/example")
        for name in [
            "service.py",
            "worker_service.py",
            "dashboard.py",
            "daemon.py",
            "server.py",
            "registry.py",
            "ipykernel_launcher",
        ]:
            self.assertIsNone(observe.job_name(["python", name], cwd, "python", True))
        self.assertTrue(observe.job_name(["python", "train.py"], cwd, "python"))

    def test_logind_failure_is_not_an_idle_user(self):
        with patch("town._login_api", side_effect=OSError):
            self.assertIsNone(town.logged_in())

    def test_logind_uses_own_uid_and_excludes_lingering(self):
        for label, expected in [
            (b"active", True),
            (b"online", True),
            (b"offline", False),
            (b"closing", False),
            (b"lingering", False),
            (b"?", None),
        ]:

            def read(uid, ptr):
                self.assertEqual(uid, UID)
                ptr._obj.value = label
                return 0

            with patch("town._login_api", return_value=(read, lambda x: None)):
                self.assertIs(town.logged_in(), expected)


class ManagedFarm(unittest.TestCase):
    def test_generic_home_jobs(self):
        command = ["python", "train.py"]
        result = observe.job_name(command, str(observe.HOME / "experiments"), "python")
        self.assertEqual(result, ("train.py", "experiments"))
        for path in ("/tmp", str(observe.HOME / ".config/run"), str(observe.HOME / "../foreign")):
            self.assertIsNone(observe.job_name(command, path, "python"))

    def test_logout_quiesces_until_next_login(self):
        # Advance the collector without sleeping or opening a browser.
        fake = SimpleNamespace(current=None)
        clock = [0, 3, 6, 35, 36, 40, 46]
        now = 0
        snapshots = []
        sensor = Mock()
        sensor.take.side_effect = [
            {"members": [{"state": state}], "warnings": []}
            for state in ("work", "job", "idle", "idle", "idle", "work")
        ]

        def sample():
            nonlocal now
            if not clock:
                return True
            now = clock.pop(0)
            return False

        def wait(_):
            snapshots.append(
                None if fake.current is None else json.loads(fake.current[1])["town"]["phase"]
            )

        stop = SimpleNamespace(is_set=sample, wait=wait)
        with tempfile.TemporaryDirectory() as folder:
            client = town.TownClient(Path(folder) / "s", Path(folder))
            with (
                patch("server.logged_in", side_effect=lambda: now in (0, 46)),
                patch("time.monotonic", side_effect=lambda: float(now)),
                patch("town.exchange", return_value=[]) as send,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                server.Farm.monitor(fake, sensor, client, True, stop)
        self.assertEqual(snapshots, ["online", "hosted", "hosted", "hosted", None, None, "online"])
        self.assertEqual(sensor.take.call_count, 6)
        self.assertEqual(
            [c.args[1]["phase"] for c in send.call_args_list],
            ["online", "hosted", "hosted", "hosted", "withdraw", "online"],
        )


class Directory(unittest.TestCase):
    def test_multiview(self):
        d = registry.Registry(NAMES)
        self.assertEqual(d.accept(A, ONLINE), [])
        self.assertEqual(d.accept(A, ONLINE), [])
        self.assertEqual(d.accept(B, HOSTED), [dict(name=NAMES[A], **ONLINE)])
        self.assertEqual(d.accept(A, ONLINE), [dict(name=NAMES[B], **HOSTED)])
        self.assertEqual(len(d.accept(C, ONLINE)), 2)
        self.assertEqual(d.accept(B, town.WITHDRAW), [])
        self.assertEqual(d.accept(A, ONLINE), [dict(name=NAMES[C], **ONLINE)])
        self.assertEqual(len(d.entries), 2)
        with self.assertRaises(PermissionError):
            d.accept(0, ONLINE)

    def test_expiry_is_monotonic(self):
        d = registry.Registry(NAMES)
        with patch("registry.time.monotonic", return_value=1):
            d.accept(A, ONLINE)
        with patch("registry.time.monotonic", return_value=18):
            self.assertEqual(len(d.accept(B, ONLINE)), 1)
        with patch("registry.time.monotonic", return_value=19):
            self.assertEqual(d.accept(B, ONLINE), [])
        with patch("registry.time.monotonic", return_value=37):
            d.expire()
            self.assertFalse(d.entries)

    def test_strict_whitelist(self):
        self.assertEqual(registry.load_accounts(town.encode(NAMES)), NAMES)
        for data in (
            b"{}",
            b'{"1":"a","1":"b"}',
            b'{"01":"a"}',
            b'{"0":"a"}',
            b'{"1":"a","2":"a"}',
            b'{"1":"<script>"}',
            b'{"1":"abc\\n"}',
            b'{"1":3}',
            b'{"1":"long farm name"}',
            b"null",
        ):
            with self.subTest(data=data), self.assertRaises(ValueError):
                registry.load_accounts(data)

    def test_undeclared_and_invalid_fields(self):
        d = registry.Registry(NAMES)
        for item in (
            None,
            [],
            1,
            "online",
            {"phase": "withdraw", "title": "X"},
            {**ONLINE, "name": "其它"},
            {**ONLINE, "uid": B},
            {**ONLINE, "phase": "live"},
            {**ONLINE, "pid": 44},
            *({**ONLINE, "job": value} for value in (True, 3.0, -1, 10**6, "2", None, [], {})),
        ):
            with self.subTest(item=item), self.assertRaises(ValueError):
                d.accept(A, item)
        self.assertFalse(d.entries)

    def test_untrusted_reply(self):
        entry = dict(name="小鱼", **ONLINE)
        for items in ([entry, entry], [{**entry, "secret": "x"}], [None], {}, [ONLINE]):
            with self.assertRaises(ValueError):
                town.validate_neighbors(items)
        self.assertEqual(town.validate_neighbors([entry]), [entry])

    def test_max_packet_and_scale(self):
        accounts = {i: "小" * 8 + str(i) for i in range(1, town.MAX_FARMS + 1)}
        d = registry.Registry(registry.load_accounts(town.encode(accounts)))
        report = {"phase": "online", **{k: 999999 for k in town.STATES}}
        for uid in accounts:
            result = d.accept(uid, report)
        self.assertEqual(len(town.validate_neighbors(result)), town.MAX_FARMS - 1)
        self.assertLess(len(town.encode(result)), town.MAX_REPLY)


class Wire(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.path = self.folder / "s"

    def serve(self, allow=None):
        self.enterContext(patch("registry.login_name", side_effect=NAMES.get))
        s = registry.TownServer(self.path, NAMES if allow is None else allow)
        self.addCleanup(s.server_close)
        worker = threading.Thread(target=s.serve_forever, args=(0.01,), daemon=True)
        worker.start()
        self.addCleanup(worker.join, 1)
        self.addCleanup(s.shutdown)
        return s.directory

    def test_private_payload_never_transmitted(self):
        d = self.serve()
        d.accept(B, HOSTED)
        client = town.TownClient(self.path, self.folder)
        members = [
            dict(
                state=k,
                project="private_project",
                pid=999,
                name="secret_name",
                title="private_title",
                events=["command"],
                id="private_id",
            )
            for k in ("work", "job", "wait", "idle", "unknown", "error")
        ]
        with patch("registry.decode", wraps=town.decode) as wire:
            answer = client.update(members, True)
            raw = wire.call_args_list[0].args[0]
            self.assertEqual(json.loads(raw), dict(phase="online", work=1, wait=1, idle=1, job=1))
        self.assertEqual(
            answer,
            {"status": "ready", "phase": "online", "neighbors": [dict(name=NAMES[B], **HOSTED)]},
        )
        self.assertIn(A, d.entries)
        self.assertEqual(client.update(members, False)["phase"], "hosted")
        client.stop_file.touch()
        self.assertEqual(client.update(members, True), {"status": "paused", "neighbors": []})
        self.assertNotIn(A, d.entries)
        client.stop_file.unlink()
        self.assertEqual(client.update(members, True)["status"], "ready")
        client.withdraw()
        self.assertNotIn(A, d.entries)

    def test_unenrolled_kernel_uid(self):
        d = self.serve({B: NAMES[B]})
        client = town.TownClient(self.path, self.folder)
        self.assertEqual(client.update([], True), {"status": "unavailable", "neighbors": []})
        self.assertEqual(d.entries, {})

    def test_bad_packets_cannot_claim_another_uid(self):
        d = self.serve()
        for packet in (
            town.encode({**ONLINE, "uid": B}),
            b"x" * 1000,
            b'{"phase":"online","phase":"withdraw"}',
            b"\xff",
        ):
            with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as s:
                s.settimeout(1)
                s.connect(str(self.path))
                s.sendall(packet)
                try:
                    self.assertEqual(s.recv(4096), b"")
                except ConnectionResetError:
                    pass
        self.assertEqual(d.entries, {})

    def test_failure_isolation(self):
        self.assertEqual(town.TownClient(None, self.folder).update([], None)["status"], "local")
        bad = town.TownClient(self.path, self.folder)
        self.assertEqual(bad.update([], True), {"status": "unavailable", "neighbors": []})
        self.serve()
        alias = self.folder / "alias"
        alias.symlink_to(self.path)
        with self.assertRaises(PermissionError):
            town.exchange(alias, ONLINE)
        self.assertEqual(bad.update([], True)["status"], "ready")
        self.assertEqual(bad.update([], None)["status"], "unverified")

    def test_state_files_require_owner_only_directory(self):
        status = server.state_path(self.folder / "state")
        self.assertEqual(status.stat().st_mode & 0o777, 0o700)
        status.chmod(0o755)
        with self.assertRaises(PermissionError):
            server.state_path(self.folder / "state")
        real = self.folder / "journal"
        real.write_text("{}")
        alias = self.folder / "redirect"
        alias.symlink_to(real)
        with self.assertRaises(PermissionError):
            observe.Journal(alias)


if __name__ == "__main__":
    unittest.main()
