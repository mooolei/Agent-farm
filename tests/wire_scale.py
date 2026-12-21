"""Drive staggered and simultaneous users through the packaged game's local packet transport.

Every client and the server run as the current user in one private test directory.
The fixture assigns a unique test index per local caller, only after the actual UID check.
"""

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import json
import os
from pathlib import Path
import secrets
import socket
import tempfile
import threading
import time
from unittest.mock import patch

from sandbox import source
import game_service
from game_link import read_reply
from ledger import Ledger, token
from town import MAX_FARMS, encode, peer_uid


def command(op, **kwargs):
    return dict(op=op, rid=secrets.token_hex(16), **kwargs)


def main():
    assert source == Path(__file__).resolve().parents[1]
    assert os.getuid() == os.geteuid() != 0
    os.umask(0o077)
    now = 1797566400
    users = [f"house{i:03d}" for i in range(MAX_FARMS)]
    with ExitStack() as stack:
        base = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="wire-")))
        game = base / "s"
        clients = {}
        book = Ledger(base / "d.sqlite", lambda: now)
        book.social.monotonic = lambda: now
        stack.callback(book.close)
        for i, owner in enumerate(users):
            assert book.social.pulse(owner, owner, dict(op="presence", nonce=token(), live=True))[
                "ok"
            ]
            assert book.request(owner, command("start"))["ok"]
            assert book.request(owner, command("setting", option="enabled", on=True))["ok"]

        def fixture_id(conn):
            assert peer_uid(conn) == os.getuid()
            return clients[conn.getpeername()]

        stack.enter_context(patch.object(game_service, "peer_uid", fixture_id))
        server = stack.enter_context(
            game_service.GameServer(game, book, lambda i: (users[i], users[i]))
        )
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        stack.callback(thread.join, 3)
        stack.callback(server.shutdown)
        metrics = []

        def exercise(action, workers):
            def run(i):
                t = time.perf_counter()
                status = "ok"
                try:
                    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as conn:
                        path = str(base / f"c-{len(metrics)}-{i}")
                        clients[path] = i
                        conn.bind(path)
                        conn.settimeout(0.35)
                        conn.connect(str(game))
                        assert peer_uid(conn) == os.getuid()
                        conn.settimeout(1.5)
                        payload = command("tend") if action == "tend" else {"op": "view"}
                        conn.sendall(encode(payload))
                        reply = read_reply(conn)
                        assert reply["ok"]
                        f = reply["farm"]
                        assert len(f["social"]["yards"]) == MAX_FARMS - 1
                        assert f["tag"] == book.social.here[users[i]].tag
                        if action == "tend":
                            assert reply["result"]["grew"]
                except (OSError, ValueError) as exc:
                    status = type(exc).__name__
                return status, (time.perf_counter() - t) * 1000

            t = time.perf_counter()
            with ThreadPoolExecutor(max_workers=workers) as pool:
                rows = list(pool.map(run, range(MAX_FARMS)))
            latency = sorted(round(v, 2) for k, v in rows)
            result = dict(
                action=action,
                workers=workers,
                users=MAX_FARMS,
                wall_ms=round((time.perf_counter() - t) * 1000, 2),
                p50=latency[MAX_FARMS // 2],
                p95=latency[int(0.95 * MAX_FARMS)],
                max_ms=latency[-1],
                outcome=dict(Counter(k for k, v in rows)),
            )
            metrics.append(result)
            print(json.dumps(result), flush=True)

        exercise("view", 32)
        exercise("view", 64)
        exercise("tend", 96)
        with (Path(os.environ["OUT"]) / "packet.json").open("x") as dest:
            json.dump(metrics, dest, indent=2)
        assert all(m["outcome"] == {"ok": MAX_FARMS} for m in metrics)
        assert book.db.execute("SELECT growth FROM tree").fetchone() == (MAX_FARMS,)
        if os.environ.get("FARM_TEST_CYCLES") == "1":
            # A long-lived sensor every three seconds per farm. Rotate the quarter
            # that also has a visible page. Let 64 sensors stop, expire, and rejoin.
            initial = now
            start = time.monotonic()
            book.social.monotonic = lambda: initial + (time.monotonic() - start)
            nonces = [book.social.here[u].nonce for u in users]
            gates = [book.social.here[u].access for u in users]
            observations = []
            cycle = 0
            seq = 0

            def exchange(i, q):
                path = str(base / f"m{cycle}-{i}-{q['op'][0]}")
                clients[path] = i
                with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as conn:
                    conn.bind(path)
                    conn.settimeout(0.35)
                    conn.connect(str(game))
                    assert peer_uid(conn) == os.getuid()
                    conn.settimeout(1.5)
                    conn.sendall(encode(q))
                    result = read_reply(conn)
                    assert result["ok"], result.get("reason")
                    return result

            def update(i):
                t = time.monotonic()
                span = 0 if cycle == 0 or (cycle == 6 and i >= 448) else 3
                exchange(i, dict(op="presence", nonce=nonces[i], live=True))
                look = exchange(i, dict(op="observe", ts=now, span=span, busy=span, events=[]))
                assert "look" in look
                opened = i % 4 == cycle % 4
                if opened:
                    f = exchange(i, {"op": "view"})["farm"]
                    assert f["tag"] == book.social.here[users[i]].tag
                    assert f["plaza"]["tree"]["growth"] == MAX_FARMS
                    if cycle in (0, 5, 7):
                        assert len(f["social"]["yards"]) == count - 1
                return 2 + int(opened), 1000 * (time.monotonic() - t)

            with ThreadPoolExecutor(max_workers=64) as pool:
                for cycle in range(8):
                    now = initial + 3 * cycle
                    count = 448 if 1 <= cycle <= 5 else MAX_FARMS
                    rows = []
                    for first in range(0, count, 64):
                        due = start + 3 * cycle + 3 * first / MAX_FARMS
                        time.sleep(max(0, due - time.monotonic()))
                        rows += list(pool.map(update, range(first, first + 64)))
                    delays = sorted(t for _, t in rows)
                    sent = sum(n for n, _ in rows)
                    seq += sent
                    row = dict(
                        cycle=cycle,
                        sensors=count,
                        browsers=count // 4,
                        packets=sent,
                        present=len(book.social.here),
                        p95_ms=round(delays[int(0.95 * count)], 1),
                        max_ms=round(delays[-1], 1),
                        elapsed_s=round(time.monotonic() - start - 3 * cycle, 3),
                    )
                    observations.append(row)
                    print(json.dumps(row), flush=True)
                    if cycle in (0, 5, 7):
                        assert row["present"] == count
            assert seq == 8496
            for i, u in enumerate(users):
                assert (book.social.here[u].access != gates[i]) == (i >= 448)
                data = json.loads(
                    book.db.execute("SELECT data FROM farms WHERE owner=?", (u,)).fetchone()[0]
                )
                assert data["growth"] == (3 if i >= 448 else 21)
                assert data["coins"] == 0
            with (Path(os.environ["OUT"]) / "cycles.json").open("x") as dest:
                json.dump(observations, dest, indent=2)
            print(
                "PASS real lease clock, 8496 packets, 64 expired and replaced gates, 448 stable gates, no gap or duplicate awards"
            )
        assert book.db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert not thread.is_alive()
    assert not any(t.name.startswith("game-request") for t in threading.enumerate())
    print(
        "PASS local packet transport, 512 distinct identities, 1536 verified views and signed-in actions, no missing or repeated growth"
    )


if __name__ == "__main__":
    main()
