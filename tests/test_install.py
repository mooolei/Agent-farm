"""Check both install plans inside a temporary directory. Never touch systemd."""

import hashlib
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import server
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

    def test_static_routes_match_the_packaged_site(self):
        assets = {name for name, _ in server.ASSETS.values()}
        self.assertEqual(assets, set(install.WEB))
        self.assertEqual(assets, {f.name for f in server.WEB.iterdir() if f.is_file()})
        plan = install.payload(None)
        self.assertNotIn(install.APP / "demo.py", plan)
        self.assertIn(install.SYSTEM / "agent-weather.service", plan)
        self.assertIn(install.SYSTEM / "agent-game.service", plan)
        for name in assets:
            self.assertEqual(plan[install.APP / "web" / name], (server.WEB / name).read_bytes())

    def test_upgrade_preserves_scope_and_checks_files_before_writing(self):
        files = install.payload({1201: "alice"})
        entry = install.APP / "server.py"
        old = b"example old server"
        original = dict(files)
        original[entry] = old
        install.write_files(self.root, original)
        self.assertRaises(FileExistsError, install.preflight, self.root, files, upgrade=True)
        with patch.dict(install.V2, {"server.py": hashlib.sha256(old).hexdigest()}):
            changes = install.preflight(self.root, files, upgrade=True)
            self.assertEqual(changes, {entry: old})
            for new in (install.payload(None), install.payload({1201: "other"})):
                with self.assertRaises(FileExistsError):
                    install.preflight(self.root, new, upgrade=True)
            self.assertEqual((self.root / entry).read_bytes(), old)
            (self.root / entry).write_bytes(b"edit after preview")
            with self.assertRaises(FileExistsError):
                install.write_files(self.root, files, changes)
            self.assertEqual((self.root / entry).read_bytes(), b"edit after preview")

    def test_upgrade_recovers_originals_after_interrupted_write(self):
        first = install.APP / "server.py"
        new = install.APP / "ledger.py"
        second = install.APP / "observe.py"
        originals = {first: b"old server", second: b"old observer"}
        install.write_files(self.root, originals)
        files = {first: b"new server", new: b"new ledger", second: b"new observer"}
        replace = install.replace_file

        def interrupt(path, data):
            if path == self.root / second:
                raise OSError("simulated interrupted write")
            replace(path, data)

        with patch.object(install, "replace_file", side_effect=interrupt):
            with self.assertRaisesRegex(OSError, "interrupted"):
                install.write_files(self.root, files, originals)
        self.assertFalse((self.root / new).exists())
        for key, data in originals.items():
            self.assertEqual((self.root / key).read_bytes(), data)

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
