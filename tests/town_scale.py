"""Load-test one temporary SQLite ledger with a full town, no system users or servers."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
import json
import os
from pathlib import Path
import secrets
import tempfile
import time

from sandbox import source
from ledger import Ledger, token
from town import MAX_FARMS, encode


def cmd(op, **kw):
    return dict(op=op, rid=secrets.token_hex(16), **kw)


def exercise(database, clients, out):
    households = [f"family_{i:03d}" for i in range(MAX_FARMS)]
    nonces = [token() for _ in households]
    now = int(datetime.fromisoformat("2026-12-24T23:59:57+08:00").timestamp())
    metrics = []

    def pulse(i):
        who = households[i]
        assert book.social.pulse(who, who, dict(op="presence", live=True, nonce=nonces[i]))["ok"]

    def ask(i, q):
        return book.request(households[i], q)

    def view(i):
        return ask(i, dict(op="view"))["farm"]

    def batch(label, run):
        def timed(i):
            t = time.perf_counter()
            value = run(i)
            return round((time.perf_counter() - t) * 1000, 2), value

        start = time.perf_counter()
        responses = list(clients.map(timed, range(MAX_FARMS)))
        latency = sorted(row[0] for row in responses)
        summary = dict(
            phase=label,
            households=len(responses),
            wall_ms=round((time.perf_counter() - start) * 1000, 2),
            p50=latency[len(latency) // 2],
            p95=latency[int(0.95 * len(latency))],
            max_ms=latency[-1],
        )
        metrics.append(summary)
        print(json.dumps(summary), flush=True)
        return [r[1] for r in responses]

    def prepare(i):
        assert ask(i, cmd("start"))["ok"]
        assert ask(i, cmd("setting", option="enabled", on=True))["ok"]
        assert ask(i, dict(op="observe", ts=now, span=0, busy=0, events=[]))["ok"]

    def scene(i):
        user = view(i)
        neighbors = user["social"]["yards"]
        assert len(neighbors) == MAX_FARMS - 1
        assert all(set(y) == {"name", "target"} and y["name"] != households[i] for y in neighbors)
        dest = households[(i + 1) % MAX_FARMS]
        return next(y["target"] for y in neighbors if y["name"] == dest), len(encode(user))

    def gifts(i):
        q = cmd("gift", item="tea", target=targets[i][0])
        receipt = ask(i, q)
        assert ask(i, q)["result"] == receipt["result"]

    def midnight(i):
        pulse(i)
        result = ask(i, dict(op="observe", ts=now, span=3, busy=3, events=[secrets.token_hex(16)]))
        assert result["ok"]
        farm = view(i)
        assert farm["coins"] == 6
        post = farm["social"]
        assert post["pantry"] == {"tea": 1} and post["unread"] == 1
        mail = post["letters"]
        assert len(mail) == 2
        letter = next(m for m in mail if m["incoming"])
        assert letter["peer"] == households[i - 1] and letter["item"] == "tea"
        return letter

    def reply(i):
        m = received[i]
        receipt = ask(i, cmd("reply", target=m["target"], letter=m["id"], item="coffee"))
        assert receipt["result"]["effect"] == "reply"
        assert ask(i, cmd("tend"))["result"]["grew"] is True

    def restart(i):
        f = view(i)
        assert f["coins"] == 6
        assert f["plaza"]["tree"]["today"] == MAX_FARMS
        assert f["plaza"]["tree"]["growth"] == MAX_FARMS
        assert f["plaza"]["tree"]["watered"] is True
        mail = f["social"]
        assert mail["pantry"] == {"tea": 1, "coffee": 1} and mail["unread"] == 1
        assert len(mail["letters"]) == 4
        for row in mail["letters"]:
            assert (
                row["peer"] == households[(i + 1) % MAX_FARMS]
                if (row["kind"] == "reply") == row["incoming"]
                else row["peer"] == households[i - 1]
            )
            assert row["answered"] == (row["kind"] == "gift")
        fresh = next(
            r["target"] for r in mail["yards"] if r["name"] == households[(i + 1) % MAX_FARMS]
        )
        assert targets[i][0] != fresh
        return f["tag"]

    with closing(Ledger(database, lambda: now)) as book:
        book.social.monotonic = lambda: now
        batch("enroll", pulse)
        batch("first-use", prepare)
        targets = batch("read-all-neighbors", scene)
        assert len(set(t[0] for t in targets)) == MAX_FARMS
        print("Largest per-farm view in bytes", max(t[1] for t in targets))
        batch("gift-and-retry", gifts)
        now += 3
        received = batch("midnight", midnight)
        batch("reply-and-tend", reply)
        assert book.db.execute("SELECT count(*) FROM letters").fetchone()[0] == MAX_FARMS * 4
    with closing(Ledger(database, lambda: now)) as book:
        book.social.monotonic = lambda: now
        assert not book.social.here
        batch("rejoin", pulse)
        tags = batch("verify-after-restart", restart)
        assert len(set(tags)) == MAX_FARMS
        assert book.db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
    with (out / "town-scale.json").open("x") as f:
        json.dump(metrics, f, indent=2)
    print(
        "PASS 512 isolated fictional farm saves, 512 gifts + 512 duplicate receipts, 512 replies, 2048 letters, 512 tree participants, midnight and SQLite reopen"
    )


if __name__ == "__main__":
    assert os.getuid() == os.geteuid() != 0
    assert source == Path(__file__).resolve().parents[1]
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="scale-") as folder, ThreadPoolExecutor(32) as workers:
        exercise(Path(folder) / "temp.sqlite", workers, Path(os.environ["OUT"]))
