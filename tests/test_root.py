"""Exercise the optional root farm with temporary files, real sockets and simulated identities."""

import json
import os
from pathlib import Path
import socket
import tempfile
import time
import unittest
from unittest.mock import patch

import gateway
import registry
import root_farm as root
import server
import town

REPORT = {"phase": "online", "work": 2, "idle": 3, "wait": 1, "job": 4}


class RootLogin(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def test_one_account_no_fallback(self):
        for directory in (
            registry.Registry(None),
            registry.Registry({1200: "other"}, include_root=True),
        ):
            with self.assertRaises(PermissionError):
                directory.accept(0, REPORT)
        directory = registry.Registry(None, include_root=True)
        directory.accept(0, REPORT)
        directory.accept(0, dict(REPORT, job=5))
        with patch.object(registry, "login_name", return_value="other"):
            self.assertEqual(directory.accept(1200, REPORT), [dict(REPORT, name="root", job=5)])
            self.assertEqual(directory.accept(0, REPORT), [dict(REPORT, name="other")])
            with self.assertRaises(ValueError):
                directory.accept(1200, dict(REPORT, name="root"))
            directory.accept(0, town.WITHDRAW)
            self.assertEqual(directory.accept(1200, REPORT), [])

    def test_system_and_foreign_sessions_excluded(self):
        self.assertFalse(root.root_session(self.base))
        for login, group, accepted in [
            ("0", "/user.slice/user-0.slice/session-1.scope", True),
            ("4294967295", "/user.slice/user-0.slice/user@0.service/app.slice/editor.scope", True),
            ("0", "/system.slice/background.service", False),
            ("4294967295", "/", False),
            ("1234", "/user.slice/user-0.slice/session-2.scope", False),
            ("0", "/user.slice/user-1234.slice/session-3.scope", False),
            ("0", "/user.slice/user-0.slice-fake/session-4.scope", False),
        ]:
            (self.base / "loginuid").write_text(login)
            (self.base / "cgroup").write_text("0::" + group + "\n")
            self.assertEqual(root.root_session(self.base), accepted)

    def test_can_never_run_as_unrestricted_root(self):
        template = "NoNewPrivs:\t1\nCapEff:\t0\nCapPrm:\t0\nCapBnd:\t0\n"
        with (
            patch.object(os, "getuid", return_value=0),
            patch.object(os, "geteuid", return_value=0),
        ):
            for value, valid in [
                (template, True),
                (template.replace("CapBnd:\t0", "CapBnd:\t1"), False),
                (template.replace("NoNewPrivs:\t1", "NoNewPrivs:\t0"), False),
                ("", False),
            ]:
                with patch.object(Path, "read_text", return_value=value):
                    self.assertEqual(root.limited_reader(), valid)
            with self.assertRaises(PermissionError):
                root.view(None)

    def test_view_directory_owned_and_not_writable(self):
        with patch.object(gateway, "VIEW_DIR", self.base):
            self.assertFalse(gateway.is_root_viewer(0))
            self.assertFalse(gateway.is_root_viewer(os.getuid() + 1))
            self.assertTrue(gateway.is_root_viewer(os.getuid()))
            self.base.chmod(0o770)
            self.assertFalse(gateway.is_root_viewer(os.getuid()))

    def test_only_private_fresh_root_snapshots(self):
        for sender, owner, age, valid in [
            (1234, "root", 0, False),
            (0, "other", 0, False),
            (0, "root", 40, False),
            (0, "root", 0, True),
        ]:
            source, dest = socket.socketpair()
            with source, dest, patch.object(root, "peer_uid", return_value=sender):
                payload = json.dumps({"user": owner, "ts": time.time() - age}).encode()
                source.sendall(payload)
                source.shutdown(socket.SHUT_WR)
                if valid:
                    self.assertEqual(root.read_snapshot(dest), payload)
                else:
                    with self.assertRaises((PermissionError, ValueError)):
                        root.read_snapshot(dest)

    def test_gateway_enforces_root_view_and_rechecks_client(self):
        path = self.base / "g"
        switch = gateway.Gateway(path, 0, include_root=True)
        self.addCleanup(switch.close)
        endpoint = switch.tcp.getsockname()
        # Even the reader cannot register itself as a web server.
        with (
            town.town_connection(path) as rejected,
            patch.object(gateway, "peer_uid", return_value=0),
        ):
            switch.register()
            self.assertEqual(rejected.recv(1), b"")
            self.assertFalse(switch.routes)
        with town.town_connection(path) as view, patch.object(gateway, "VIEW_DIR", self.base):
            switch.register()
            self.assertEqual(list(switch.routes), [0])
            for uid in (None, 1234):
                with (
                    socket.create_connection(endpoint, timeout=2) as browser,
                    patch.object(gateway, "client_uid", return_value=uid),
                ):
                    switch.dispatch()
                    self.assertIn(b"503", browser.recv(128))
            with server.Farm(
                ("127.0.0.1", 0), root.handler_type(), bind_and_activate=False
            ) as farm:
                farm.current = (time.monotonic(), b'{"user":"root"}')
                for second_uid, code in [(0, 200), (None, 403), (1234, 403)]:
                    with (
                        socket.create_connection(endpoint, timeout=2) as browser,
                        patch.object(gateway, "client_uid", return_value=0),
                    ):
                        switch.dispatch()
                        data, fds, _, _ = socket.recv_fds(view, 1, 1)
                        self.assertEqual(data, b"F")
                        self.assertEqual(len(fds), 1)
                        browser.sendall(
                            f"GET /api/snapshot HTTP/1.1\r\nHost: 127.0.0.1:{endpoint[1]}\r\nConnection: close\r\n\r\n".encode()
                        )
                        with (
                            socket.socket(fileno=fds[0]) as worker,
                            patch.object(gateway, "client_uid", return_value=second_uid),
                        ):
                            farm.finish_request(worker, worker.getpeername())
                        with browser.makefile("rb") as stream:
                            actual = stream.read()
                        self.assertIn(f"HTTP/1.1 {code}".encode(), actual)
                        self.assertEqual(b'"root"' in actual, code == 200)

    def test_ordinary_worker_cannot_register_for_zero(self):
        with patch.object(gateway, "VIEW_DIR", self.base / "absent"):
            path = self.base / "g"
            switch = gateway.Gateway(path, 0, include_root=True)
            self.addCleanup(switch.close)
            with (
                town.town_connection(path),
                patch.object(gateway, "login_name", return_value="developer"),
            ):
                switch.register()
                self.assertEqual(list(switch.routes), [os.getuid()])
                self.assertNotIn(0, switch.routes)
