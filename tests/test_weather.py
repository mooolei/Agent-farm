import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import weather as w


class Weather(unittest.TestCase):
    def test_hysteresis_and_expiry(self):
        f = w.Forecast()
        self.assertEqual(
            f.update(11, cpu=0.70, gpu=0.82, ram=0.89, disk=0.96),
            dict(ts=11, cpu="wind", gpu="bright", ram="cloud", disk="low"),
        )
        for t in range(12, 55):
            self.assertEqual(f.update(t, cpu=0.67 if t % 2 else 0.69)["cpu"], "wind")
        self.assertEqual(f.update(56, cpu=0.12)["cpu"], "calm")
        self.assertEqual(f.update(57, ram=0.98)["ram"], "rain")
        self.assertEqual(f.update(58, ram=0.90)["ram"], "rain")
        self.assertEqual(f.update(120, ram=0.1)["ram"], "calm")
        self.assertEqual(f.update(89, ram=0.9)["ram"], "cloud")

    def test_no_guessing(self):
        for output in ["[N/A]\n", "10\nnot available\n", "", "101\n", "-1\n"]:
            with (
                patch("weather.subprocess.check_output", return_value=output),
                patch("weather.cpu_time", return_value=(4, 2)),
                patch("weather.memory_pressure", side_effect=OSError),
                patch("weather.disk_pressure", return_value=None),
            ):
                self.assertEqual(w.Station(Path("/")).sample()["gpu"], "unknown")
        with patch("weather.subprocess.check_output", return_value="5\n83\n") as run:
            self.assertEqual(w.gpu_pressure(), 0.83)
            self.assertEqual(run.call_args.args[0][1], "--query-gpu=utilization.gpu")
        with patch(
            "weather.subprocess.check_output", side_effect=subprocess.TimeoutExpired("gpu", 2)
        ):
            self.assertEqual(w.Station(Path("/absent")).sample()["gpu"], "unknown")

    def test_mount_only_and_cpu_delta(self):
        with patch.object(Path, "is_mount", return_value=True), patch("weather.os.statvfs") as read:
            read.return_value.f_bavail = 10
            read.return_value.f_blocks = 100
            self.assertAlmostEqual(w.disk_pressure(Path("/")), 0.9)
            read.assert_called_once_with(Path("/"))
        with patch("weather.cpu_time", side_effect=[(120, 30), (220, 50), (212, 56)]):
            s = w.Station(Path("/"), False)
            self.assertIsNone(s.cpu())
            self.assertAlmostEqual(s.cpu(), 0.8)
            self.assertIsNone(s.cpu())

    def test_only_shared_coarse_file(self):
        with TemporaryDirectory() as folder:
            target = Path(folder) / "sky.json"
            data = w.Forecast().update(999, ram=0.91)
            w.publish(target, data)
            self.assertEqual(w.current(target, 1005), data)
            self.assertEqual(target.stat().st_mode & 0o777, 0o644)
            self.assertIsNone(w.current(target, 998))
            self.assertIsNone(w.current(target, 1044))
            for invalid in [
                dict(data, pid=7),
                dict(data, gpu=5),
                dict(data, ts=True),
                {"name": "test"},
            ]:
                target.write_text(json.dumps(invalid))
                self.assertIsNone(w.current(target, 1005))
            target.write_text("{")
            self.assertIsNone(w.current(target, 1005))
            link = Path(folder) / "alias"
            link.symlink_to(target)
            self.assertIsNone(w.current(link))
            with self.assertRaises(PermissionError):
                w.publish(link, data)
            self.assertEqual(os.stat(target).st_size, 1)

    def test_multiple_readers_do_not_probe(self):
        with TemporaryDirectory() as folder, patch("weather.gpu_pressure") as gpu:
            gpu.return_value = 0.82
            target = Path(folder) / "weather"
            s = w.Station(Path("/"))
            w.publish(target, s.sample())
            for _ in range(128):
                self.assertEqual(w.current(target)["gpu"], "bright")
            gpu.assert_called_once()
