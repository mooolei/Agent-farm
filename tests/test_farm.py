import io
import json
import os
import sqlite3
import tempfile
import threading
import time
import unittest
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import Mock, patch

import observe as o
import server as s


class Sandbox(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name).resolve()
        self.enterContext(
            patch.multiple(
                o, HOME=self.home, CODEX=self.home / ".codex", CLAUDE=self.home / ".claude"
            )
        )


class Isolation(Sandbox):
    def test_codex_snapshot(self):
        """Exercise both local indexes without needing an account or an active agent."""
        now = int(time.time())
        o.CODEX.mkdir()
        with closing(sqlite3.connect(o.CODEX / "state_5.sqlite")) as db:
            db.executescript("""
                CREATE TABLE threads(id, cwd, tokens_used, name, updated_at, source, archived, created_at);
                CREATE TABLE thread_spawn_edges(parent_thread_id, child_thread_id);
            """)
            db.execute(
                "INSERT INTO threads VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    "thread-demo",
                    "/workspace/projects/bluebird",
                    42,
                    "Draft birds",
                    now,
                    "cli",
                    0,
                    now,
                ),
            )
            db.commit()
        with closing(sqlite3.connect(o.CODEX / "thread_history_1.sqlite")) as db:
            db.executescript("""
                CREATE TABLE thread_turns(thread_id, status, started_at, completed_at,
                    turn_id, rollout_ordinal);
                CREATE TABLE thread_items(thread_id, turn_id, rollout_ordinal, item_type,
                    created_at_ms, completed_at_ms, item_json);
            """)
            db.execute(
                "INSERT INTO thread_turns VALUES(?, ?, ?, NULL, 1, 1)",
                ("thread-demo", "inProgress", now - 40),
            )
            item = json.dumps(dict(status="waitingForApproval", command="not-for-display"))
            db.execute(
                "INSERT INTO thread_items VALUES(?, 1, 1, ?, ?, NULL, ?)",
                ("thread-demo", "commandExecution", now * 1000, item),
            )
            db.commit()

        with closing(o.read_db("state_5.sqlite")) as db:
            self.assertEqual(db.execute("PRAGMA query_only").fetchone()[0], 1)
        with patch.object(o, "process_activity", return_value=({}, {"thread-demo"}, [], {})):
            masked = o.Observer(state_dir=self.home / "state").take()
            named = o.Observer(show_names=True, state_dir=self.home / "state").take()
        self.assertFalse(masked["showNames"])
        self.assertEqual(masked["warnings"], [])
        self.assertEqual(masked["members"][0]["state"], "wait")
        self.assertEqual(masked["members"][0]["title"], "等待确认")
        self.assertEqual(masked["members"][0]["project"], "分区 01")
        self.assertTrue(named["showNames"])
        self.assertEqual(named["members"][0]["title"], "Draft birds")
        self.assertEqual(named["members"][0]["project"], "bluebird")
        saved = (self.home / "state/members.json").read_text()
        for label in ("Draft birds", "bluebird"):
            self.assertNotIn(label, json.dumps(masked) + saved)
        for raw in ("thread-demo", "/workspace/", "not-for-display"):
            self.assertNotIn(raw, json.dumps([masked, named]) + saved)

    def test_no_local_agents(self):
        with patch.object(o, "process_activity", return_value=({}, set(), [], {})):
            snapshot = o.Observer(state_dir=self.home / "state").take()
        for field in ("members", "warnings", "ranks"):
            self.assertEqual(snapshot[field], [])

    def test_owner(self):
        self.assertIsNotNone(o.owned_process(Path(f"/proc/{os.getpid()}")))
        self.assertIsNone(o.owned_process(Path(f"/proc/{os.getpid()}"), o.UID + 1))
        with patch.object(o.os, "geteuid", return_value=o.UID + 1):
            with self.assertRaises(PermissionError):
                o.Observer()

    def test_symlink(self):
        with tempfile.TemporaryDirectory(dir=self.home) as folder:
            target = Path(folder) / "own"
            target.touch()
            alias = Path(folder) / "link"
            alias.symlink_to(target)
            self.assertFalse(o.private(alias))
            self.assertTrue(o.private(target))
            self.assertFalse(o.private(Path("/etc/passwd")))

    def test_peer(self):
        conn = Mock()
        conn.getpeername.return_value = ("127.0.0.1", 0xFAFA)
        conn.getsockname.return_value = ("127.0.0.1", 8765)
        for uid, expected in [(o.UID, True), (o.UID + 1, False)]:
            for addr in ("0100007F", "0000000000000000FFFF00000100007F"):
                buf = f" 0: {addr}:FAFA {addr}:223D 01 tx tr retr {uid} 0 1\n"
                with patch("builtins.open", side_effect=lambda *a, data=buf: io.StringIO(data)):
                    self.assertEqual(s.client_is_owner(conn), expected)
        with patch("builtins.open", side_effect=PermissionError):
            self.assertFalse(s.client_is_owner(conn))
        conn.getpeername.return_value = ("127.0.0.2", 0xFAFA)
        self.assertFalse(s.client_is_owner(conn))

    def test_origin(self):
        host = {"Host": "localhost:8765"}
        self.assertTrue(s.origin_ok(host, 8765))
        for additional in [
            {"Host": "other:8765"},
            {"Origin": "http://localhost:9000"},
            {"X-Forwarded-For": "10.1.2.3"},
            {"Sec-Fetch-Site": "cross-site"},
        ]:
            self.assertFalse(s.origin_ok({**host, **additional}, 8765))

    def test_redaction(self):
        for secret in [
            "https://invalid.test",
            "somebody@host",
            "token=123",
            "/home/example/work",
            "x" * 99,
        ]:
            self.assertEqual(o.safe_title(secret), "")
        self.assertEqual(o.safe_title("测试任务"), "测试任务")

    def test_http(self):
        farm = self.enterContext(s.Farm(("127.0.0.1", 0), s.Handler))
        obs = o.Observer(state_dir=self.home / "state")
        now = int(time.time())
        m = o.member(
            "Codex",
            "session-test",
            "client-name",
            "work",
            "执行命令",
            now,
            now,
            [],
            "test",
            title="sensitive-title",
        )
        obs.labels([m])
        ranks = obs.journal.update([m], now)
        body = json.dumps(dict(ts=now, members=[m], ranks=ranks)).encode()
        farm.current = (time.monotonic(), body)
        thread = threading.Thread(target=farm.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(farm.shutdown)
        self.assertNotIn(b"client-name", body)
        self.assertNotIn(b"sensitive-title", body)
        self.assertNotIn(b"session-test", body)
        self.assertNotIn("client-name", obs.journal.path.read_text())
        for method, route, headers, status in [
            ("POST", "/api/snapshot", {}, 501),
            ("GET", "/api/snapshot", {"Host": "invalid"}, 403),
            ("GET", "/api/snapshot", {"Origin": "http://remote.invalid"}, 403),
            ("GET", "/../observe.py", {}, 404),
            ("GET", "/server.py", {}, 404),
            ("GET", "/api/snapshot", {}, 200),
        ]:
            client = HTTPConnection("127.0.0.1", farm.server_port, timeout=4)
            try:
                client.request(method, route, headers=headers)
                r = client.getresponse()
                self.assertEqual(r.status, status)
                data = r.read()
                if status == 200:
                    decoded = json.loads(data)
                    self.assertEqual("分区 01", decoded["members"][0]["project"])
                    self.assertLess(abs(time.time() - decoded["ts"]), 10)
                    self.assertNotIn(b"/home/", data)
                    for obj in decoded["members"]:
                        self.assertFalse(
                            set(obj).intersection(
                                {
                                    "cwd",
                                    "cmdline",
                                    "text",
                                    "history",
                                    "secret",
                                    "message",
                                    "token",
                                    "tokens",
                                }
                            )
                        )
            finally:
                client.close()


class States(Sandbox):
    def test_turn(self):
        for args, expect in [
            (("completed", None, 120, True), "idle"),
            (("interrupted", None, 12, True), "idle"),
            (("failed", None, 200, True), "error"),
            (("inProgress", None, 901, True), "unknown"),
            (("inProgress", None, 1, False), "unknown"),
            (("inProgress", "waitingForApproval", 18, True), "wait"),
            (("inProgress", "requestUserInput", 40, True), "wait"),
            (("inProgress", None, 6, True), "work"),
        ]:
            self.assertEqual(o.codex_state(*args), expect)

    def test_subagent(self):
        self.assertEqual(o.claude_state("busy", 200, "等待模型", False, True)[0], "unknown")
        self.assertEqual(o.claude_state("busy", 8, "等待模型", False, True)[0], "work")
        self.assertEqual(o.claude_state("busy", 8, "本轮完成", True, False)[0], "idle")
        self.assertEqual(o.claude_state("waiting_for_permission", 1, "", False, False)[0], "wait")

    def test_transcript(self):
        with tempfile.TemporaryDirectory(dir=self.home) as folder:
            path = Path(folder) / "agent-1234.jsonl"
            stamp = "2025-01-01T12:00:00Z"
            meta = {
                "sessionId": "session01",
                "cwd": "/workspace/projects/brush",
                "status": "busy",
            }
            event = dict(
                timestamp=stamp,
                type="assistant",
                message=dict(
                    content=[{"type": "tool_use", "name": "Write", "input": "never-display"}]
                ),
            )
            path.write_text("corrupt\n" + json.dumps(event) + "\n[]\nnull\n")
            c = o.Claude()
            m = c.one(meta, path, time.time(), "owner1")
            self.assertEqual(m["action"], "编写代码")
            self.assertNotIn("never-display", json.dumps(m))
            path.with_suffix(".meta.json").write_text('{"finished":true}')
            self.assertIsNone(c.one(meta, path, time.time(), "owner1"))
            path.write_text(json.dumps({**event, "message": {"stop_reason": "end_turn"}}))
            self.assertTrue(o.tail_events(path, path.stat())[1])

    def test_anonymous_script_groups(self):
        obs = o.Observer(state_dir=self.home)

        def job(project, script):
            return dict(state="job", project=project, title=script, action="running", pid=31)

        jobs = [
            job("blue", "red.py"),
            job("blue", "red.py"),
            job("blue", "sky.py"),
            job("lake", "red.py"),
        ]
        obs.labels(jobs)
        self.assertEqual(
            [m["scriptLabel"] for m in jobs],
            ["脚本 01", "脚本 01", "脚本 02", "脚本 03"],
        )
        self.assertNotIn(".py", str(jobs) + str(obs.journal.data))
        self.assertTrue(all("pid" not in m and m["title"] == "running" for m in jobs))
        later = [job("lake", "red.py")]
        obs.labels(later)
        self.assertEqual(later[0]["scriptLabel"], "脚本 03")
        obs.labels([])
        self.assertEqual(obs.script_numbers, {})

    def test_project(self):
        self.assertEqual(o.project("/workspace/projects/brush/icons"), "brush")
        self.assertEqual(o.project("/workspace/ink"), "ink")
        self.assertEqual(o.project(str(self.home)), "日常工作")
        self.assertEqual(o.project("/tmp/.hidden"), "日常工作")

    def test_optional_names(self):
        obs = o.Observer(state_dir=self.home, show_names=True)
        m = {"title": "session label", "project": "ink"}
        obs.labels([m])
        self.assertEqual(m["project"], "ink")
        self.assertEqual(m["title"], "session label")

    def test_partition_ids(self):
        def batch(names):
            return [dict(project=p, title="title", action="work") for p in names]

        items = batch(["one", "two", "one"])
        obs = o.Observer(state_dir=self.home)
        obs.labels(items)
        self.assertEqual([m["project"] for m in items], ["分区 01", "分区 02", "分区 01"])
        obs.journal.save()
        later = batch(["two", "three"])
        o.Observer(state_dir=self.home).labels(later)
        self.assertEqual([m["project"] for m in later], ["分区 02", "分区 03"])

    def test_jobs(self):
        cwd = "/workspace/projects/ink"
        for args, detected in [
            (["python", "-u", "render.py"], True),
            (["python", "-m", "train"], True),
            (["python", "server.py"], False),
            (["python", "-c", "train"], False),
            (["python", "-m", "unittest"], False),
            (["python", "-m", "pytest"], False),
        ]:
            self.assertEqual(bool(o.job_name(args, cwd, "python")), detected)
        self.assertIsNotNone(o.job_name(["python", "execute.py"], cwd, "python", True))
        self.assertIsNone(o.job_name(["python", "train.py"], "/tmp", "python"))
        tree = {1: {"parent": 0}, 2: {"parent": 1}, 3: {"parent": 2}}
        self.assertEqual(o.child_root(3, tree, {1, 3}), 1)

    def test_day(self):
        with tempfile.TemporaryDirectory(dir=self.home) as folder:
            p = Path(folder) / "test.json"
            j = o.Journal(p)
            t = int(o.dt.datetime(2025, 1, 2, 12).timestamp())

            def m(tokens):
                return o.member(
                    "Codex", "1", "P", "work", "思考中", t, t, [], "test", tokens=tokens
                )

            j.update([m(10)], t)
            r = j.update([m(25)], t + 3)[0]
            self.assertEqual((r["work"], r["tokens"]), (3, 15))
            self.assertEqual(j.update([m(35)], t + 600)[0]["work"], 3)
            j.save()
            r2 = o.Journal(p).update([m(42)], t + 86400)[0]
            self.assertEqual((r2["work"], r2["name"]), (0, r["name"]))


if __name__ == "__main__":
    unittest.main()
