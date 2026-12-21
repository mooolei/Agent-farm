"""Decode every GIF frame with Pillow and compare six of them with Chromium's decoder and source."""

import json
from pathlib import Path
import statistics
import sys
import re

import numpy as np
from PIL import Image


def verify(where):
    (gif,) = where.glob("*.gif")
    assert re.fullmatch(r"farm-20\d\d-\d\d-\d\d.gif", gif.name)
    raw = gif.read_bytes()
    assert raw.startswith(b"GIF89a") and raw[-1] == 59
    for token in (
        b"SENSITIVE_",
        b"HIDDEN_",
        b"Codex",
        b"agent-farm",
        b"X-Farm-Key",
        "汽水工坊".encode(),
        b"alice",
        b"bob_private",
    ):
        assert token not in raw
    info = dict(file=gif.name, bytes=len(raw), samples=[])
    with Image.open(gif) as im:
        assert im.format == "GIF" and im.size == (800, 450)
        assert im.info["loop"] == 0 and "comment" not in im.info and im.n_frames == 288
        elapsed = 0
        for i in range(im.n_frames):
            im.seek(i)
            im.load()
            delay = im.info["duration"]
            assert delay in (100, 110) and abs(elapsed - i * 30000 / 288) <= 6
            if i in (0, 40, 84, 144, 196, 287):
                pixels = np.asarray(im.convert("RGB"), dtype=np.int16)
                with (
                    Image.open(where / f"ref-{i}.png") as ref,
                    Image.open(where / f"decoded-{i}.png") as browser,
                ):
                    source = np.asarray(ref.convert("RGB"), dtype=np.int16)
                    check = np.asarray(browser.convert("RGB"), dtype=np.int16)
                    assert pixels.shape == source.shape == check.shape == (450, 800, 3)
                    error = np.abs(pixels - source)
                    same = np.abs(check - pixels)
                    row = dict(
                        frame=i,
                        at_ms=elapsed,
                        mean_absolute_error=round(float(error.mean()), 3),
                        p99=float(np.percentile(error, 99)),
                        other_decoder_max=int(same.max()),
                    )
                    print(row)
                    info["samples"].append(row)
                    assert (
                        row["mean_absolute_error"] < 9
                        and row["p99"] < 40
                        and row["other_decoder_max"] <= 1
                    )
            elapsed += delay
        assert elapsed == 30000
        info.update(
            duration_ms=elapsed,
            frames=im.n_frames,
            resolution=im.size,
            mean_error=statistics.mean(r["mean_absolute_error"] for r in info["samples"]),
        )
    ink = json.loads((where / "canvas-text.json").read_text())
    for mark in [
        "00:00",
        "12:00",
        "23:55",
        "未观测",
        "A01",
        "院子里静悄悄",
        "匿名回放 · A 为临时编号",
    ]:
        assert mark in ink
    assert not re.search("HIDDEN|SENSITIVE|PRIVATE|汽水工坊|Codex|Claude|齿轮|计划", str(ink))
    (where / "gif-verification.json").write_text(json.dumps(info, ensure_ascii=False, indent=2))
    print(
        f"PASS {im.n_frames} frames, {elapsed} ms, {len(raw)} bytes; six source/decoder comparisons and anonymous text"
    )


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
