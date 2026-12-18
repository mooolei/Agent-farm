"""Exercise real local sockets. Simulate any second identity in memory only."""

import os
from pathlib import Path
import socket
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import gateway
import registry
import server
import town

UID = os.getuid()
REPORT = {"phase": "online", "work": 11, "idle": 1, "wait": 0, "job": 89}


class Identities(unittest.TestCase):
    def test_login_user_policy(self):
        for uid in (0, 1, 999, 65534, -1, 2**32 - 1):
            self.assertIsNone(town.login_name(uid))
        for name, shell, allowed in (
            ("developer.19", "/bin/bash", True),
            ("test-worker_7@corp", "/bin/zsh", True),
            ("x", "/usr/sbin/nologin", False),
            ("x", "/bin/false", False),
            ("<script>", "/bin/bash", False),
        ):
            record = SimpleNamespace(pw_uid=1555, pw_name=name, pw_shell=shell)
            with patch.object(town.pwd, "getpwuid", return_value=record):
                self.assertEqual(town.login_name(1555), name if allowed else None)
                self.assertIsNone(town.login_name(1666))
        with patch.object(town.pwd, "getpwuid", side_effect=KeyError):
            self.assertIsNone(town.login_name(1444))

    def test_open_registry_uses_os_username_only(self):
        store = registry.Registry(None)
        accounts = {1501: "dev.a", 1502: "very-long-member-name@team"}
        with patch.object(registry, "login_name", side_effect=accounts.get):
            self.assertEqual(store.accept(1501, REPORT), [])
            self.assertEqual(store.accept(1501, REPORT), [])
            other = store.accept(1502, REPORT)
            self.assertEqual(other, [{"name": accounts[1501], **REPORT}])
            self.assertEqual(
                town.validate_neighbors(store.accept(1501, REPORT)),
                [{"name": accounts[1502], **REPORT}],
            )
            for key in ("uid", "name", "project", "title", "members"):
                with self.assertRaises(ValueError):
                    store.accept(1502, {key: "another-person", **REPORT})
            with self.assertRaises(PermissionError):
                store.accept(0, REPORT)

    def test_private_before_first_connection_and_after_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            client = town.TownClient(base / "uninstalled", base, local_until_ready=True)
            self.assertEqual(client.update([], True)["status"], "local")
            with patch.object(town, "exchange", return_value=[]):
                self.assertEqual(client.update([], True)["status"], "ready")
            self.assertEqual(client.update([], True)["status"], "unavailable")


class Routes(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("gateway.login_name", return_value="local.fixture"))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "g"
        self.switch = gateway.Gateway(self.path, 0)
        self.addCleanup(self.switch.close)
        self.endpoint = self.switch.tcp.getsockname()

    def connect(self):
        channel = self.enterContext(town.town_connection(self.path))
        self.switch.register()
        return channel

    def test_correct_uid_and_repeat_join(self):
        first = self.connect()
        owner = self.switch.routes[UID]
        duplicate = self.connect()
        self.assertIs(self.switch.routes[UID], owner)
        self.assertEqual(duplicate.recv(1), b"")
        with socket.create_connection(self.endpoint, timeout=1) as browser:
            self.switch.dispatch()
            data, fds, _, _ = socket.recv_fds(first, 1, 1)
            self.assertEqual(data, b"F")
            self.assertEqual(len(fds), 1)
            with socket.socket(fileno=fds[0]) as accepted:
                self.assertTrue(server.client_is_owner(accepted))
                with patch.object(server, "client_uid", return_value=UID + 1):
                    self.assertFalse(server.client_is_owner(accepted))
                self.assertEqual(accepted.getpeername(), browser.getsockname())
                accepted.sendall(b"ok")
                self.assertEqual(browser.recv(2), b"ok")
        first.close()
        self.connect()
        self.assertIsNot(self.switch.routes[UID], owner)

    def test_missing_credential_or_different_user_never_reaches_owner(self):
        channel = self.connect()
        for unknown in (None, 0, UID + 1):
            with socket.create_connection(self.endpoint, timeout=1) as browser:
                with patch.object(gateway, "client_uid", return_value=unknown):
                    self.switch.dispatch()
                self.assertTrue(browser.recv(128).startswith(b"HTTP/1.1 503 "))
        channel.setblocking(False)
        with self.assertRaises(BlockingIOError):
            channel.recv(1)

    def test_unregistered_user_is_not_sent_to_default_farm(self):
        with socket.create_connection(self.endpoint, timeout=1) as browser:
            self.switch.dispatch()
            self.assertIn(b"503 Service Unavailable", browser.recv(160))

    def test_unlisted_or_reassigned_uid_cannot_register(self):
        for members in [{UID + 1: "local.fixture"}, {UID: "previous.owner"}]:
            self.switch.accounts = members
            channel = self.connect()
            self.assertEqual(channel.recv(1), b"")
            self.assertFalse(self.switch.routes)
        self.switch.accounts = {UID: "local.fixture"}
        self.connect()
        self.assertIn(UID, self.switch.routes)

    def test_untrusted_endpoints(self):
        link = self.path.with_name("link")
        link.symlink_to(self.path)
        with self.assertRaises(PermissionError):
            with town.town_connection(link):
                self.fail("accepted link")
        with patch.object(town, "peer_uid", return_value=UID + 1):
            with self.assertRaises(PermissionError):
                with town.town_connection(self.path):
                    self.fail("accepted swapped endpoint")
