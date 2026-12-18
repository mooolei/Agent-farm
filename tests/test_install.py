"""Check both install plans inside a temporary directory. Never touch systemd."""

from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from deploy import install
from town import load_accounts


class Installer(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()

    def test_selected_users_and_unattended_login_are_separate(self):
        users = {1201: "dev.one", 1202: "another-user-02"}
        files = install.payload(users)
        self.assertEqual(load_accounts(files[install.POLICY]), users)
        all_users = install.SYSTEM / "user@.service.d/60-agent-town.conf"
        self.assertNotIn(all_users, files)
        for uid in users:
            unit = install.SYSTEM / f"user@{uid}.service.d/60-agent-town.conf"
            self.assertIn(b"Wants=agent-farm@%i.service", files[unit])
        for unit in install.UNITS:
            data = files[install.SYSTEM / unit]
            self.assertIn(b"--members /etc/agent-town/members.json", data)
            self.assertNotIn(b"--login-users", data)
        for _ in range(2):
            install.preflight(self.root, files)
            install.write_files(self.root, files)
        self.assertTrue((self.root / install.APP / "web/demo.js").is_file())
        public = install.payload(None)
        self.assertIn(all_users, public)
        self.assertNotIn(install.POLICY, public)
        self.assertIn(b"--login-users", public[install.SYSTEM / "agent-town.service"])
        with self.assertRaises(FileExistsError):
            install.preflight(self.root, public)

    def test_conflicts_and_links_stop_before_writing(self):
        files = install.payload(None)
        directory = self.root / install.APP
        directory.mkdir(parents=True)
        old = directory / "server.py"
        old.write_bytes(b"existing installation")
        with self.assertRaises(FileExistsError):
            install.preflight(self.root, files)
        self.assertEqual(old.read_bytes(), b"existing installation")
        self.assertFalse((self.root / install.SYSTEM).exists())
        old.unlink()
        old.symlink_to(self.root / "missing")
        with self.assertRaises(FileExistsError):
            install.preflight(self.root, files)
        old.unlink()
        directory.chmod(0o777)
        with self.assertRaises(PermissionError):
            install.preflight(self.root, files)

    def test_root_is_an_explicit_add_on_only(self):
        standard = install.payload(None)
        with self.assertRaises(ValueError):
            install.payload({1201: "alice"}, include_root=True)
        extra = install.payload(None, include_root=True)
        self.assertNotIn(install.APP / "root_farm.py", standard)
        self.assertIn(install.APP / "root_farm.py", extra)
        for plan in (standard, extra, extra):
            install.preflight(self.root, plan)
            install.write_files(self.root, plan)
        for service in install.SERVICES:
            self.assertIn(
                b"--include-root", extra[install.SYSTEM / f"{service}.d/70-root-login.conf"]
            )
        reader = extra[install.SYSTEM / "agent-farm@0.service.d" / install.ROOT_DROP]
        self.assertIn(b"--reader", reader)
        self.assertIn(b"PrivateNetwork=yes", reader)
        self.assertIn(b"RestrictAddressFamilies=AF_UNIX", reader)
        viewer = extra[install.SYSTEM / "agent-town-root-view.service"]
        self.assertIn(b"DynamicUser=yes", viewer)
        self.assertIn(b"--view", viewer)
        self.assertIn(b"SocketMode=0600", extra[install.SYSTEM / "agent-town-root-view.socket"])
        with self.assertRaises(FileExistsError):
            install.preflight(self.root, standard)

    def test_root_login_activation_requires_opt_in(self):
        lines = "user@0.service loaded active running\nuser@1200.service loaded active running"
        with (
            patch.object(install, "system", return_value=SimpleNamespace(stdout=lines)),
            patch.object(install, "command", return_value=SimpleNamespace(stdout="online")),
            patch.object(install.pwd, "getpwuid", return_value=SimpleNamespace(pw_shell="/bin/sh")),
        ):
            self.assertEqual(list(install.online_uids()), [1200])
            self.assertEqual(list(install.online_uids(include_root=True)), [0, 1200])

    def test_policy_needs_real_login_accounts(self):
        for uid, shell in [
            (0, "/bin/bash"),
            (999, "/bin/sh"),
            (65534, "/bin/sh"),
            (1234, "/bin/false"),
        ]:
            account = SimpleNamespace(pw_name="one", pw_uid=uid, pw_shell=shell)
            with patch("deploy.install.pwd.getpwnam", return_value=account):
                with self.assertRaises(ValueError):
                    install.selected(["one"])
        with patch("deploy.install.pwd.getpwnam", side_effect=KeyError):
            with self.assertRaises(ValueError):
                install.selected(["missing-user"])

    @patch("deploy.install.activate")
    def test_apply_is_not_implicit(self, activate):
        with (
            patch("sys.argv", ["install.py", "--login-users"]),
            patch("deploy.install.write_files") as write,
        ):
            install.main()
        activate.assert_not_called()
        write.assert_not_called()
        with patch("sys.argv", ["install.py", "--apply"]), self.assertRaises(SystemExit):
            with patch("sys.stderr"):
                install.main()
        activate.assert_not_called()
