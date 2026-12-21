"""Per-farm view adapter. Only bounded, anonymous game commands cross the wire."""

from collections import deque
import hashlib
import queue
import secrets
import threading
import time

from ledger import MAX_GAP, PLAZA_ACTIONS, Reject, require, validate
from town import decode, encode, town_connection

PACKET_LIMIT = 16384
REPLY_BLOCK = 128 * 1024
REPLY_LIMIT = 8 * 1024 * 1024


def opaque(*parts):
    return hashlib.blake2s(encode(parts), digest_size=16).hexdigest()


class Samples:
    def __init__(self):
        self.previous = {}
        self.at = None
        self.known = frozenset()

    def project(self, state):
        now = int(state["ts"])
        current = {}
        friends = set()
        for m in state["members"]:
            if m["state"] == "job" or m["kind"] == "计算":
                continue
            m["friend"] = opaque("bond", m["id"])
            friends.add(m["friend"])
            if m["kind"] in ("Codex", "Claude"):
                current[m["id"]] = m
        self.known = frozenset(friends)
        valid = not state.get("warnings")
        report = dict(op="observe", ts=now, span=0, busy=0, events=[])
        if valid and self.at is not None and 0 < now - self.at <= MAX_GAP:
            report["span"] = now - self.at
            for ident, (old, round_id) in self.previous.items():
                m = current.get(ident)
                if old != "work" or not m:
                    continue
                # A whole interval counts at most once, even for a crowd of helpers.
                if m["state"] == "work":
                    report["busy"] = now - self.at
                confirmed = m.get("confirmed")
                if (
                    m["state"] == "idle"
                    and m.get("action") == "本轮完成"
                    and m.get("round")
                    and (m["kind"] != "Codex" or m["round"] == round_id)
                    and type(confirmed) is int
                    and self.at <= confirmed <= now
                    and len(report["events"]) < 128
                ):
                    report["events"].append(opaque("reward", ident, m["round"]))
                    report["busy"] = max(report["busy"], confirmed - self.at)
        self.at = now if valid else None
        self.previous = (
            {k: (v["state"], v.get("round")) for k, v in current.items()} if valid else {}
        )
        return report


def send_reply(sock, raw):
    # Linux SOCK_SEQPACKET has a per-message limit. A long-lived household can
    # have many retired partners. Keep the usual small reply to a single packet.
    require(0 < len(raw) <= REPLY_LIMIT)
    while len(raw) > REPLY_BLOCK:
        sock.sendall(b"\0" + raw[:REPLY_BLOCK])
        raw = raw[REPLY_BLOCK:]
    sock.sendall(raw)


def read_reply(sock):
    # NUL never occurs literally in a JSON document. Reject a partial sequence,
    # oversized or short continuation even if the JSON prefix happens to parse.
    raw = bytearray()
    while True:
        part = sock.recv(REPLY_BLOCK + 2)
        more = part.startswith(b"\0")
        require(len(part) == REPLY_BLOCK + 1 if more else 0 < len(part) <= REPLY_BLOCK)
        raw.extend(part[1:] if more else part)
        require(len(raw) <= REPLY_LIMIT)
        if not more:
            return decode(raw, REPLY_LIMIT)


def exchange(path, data):
    body = encode(data)
    require(len(body) <= PACKET_LIMIT)
    with town_connection(path) as sock:
        sock.settimeout(1.5)
        sock.sendall(body)
        result = read_reply(sock)
    if not isinstance(result, dict) or type(result.get("ok")) is not bool:
        raise OSError("game service unavailable")
    return result


class Link:
    def send(self, data):
        return exchange(self.path, data)

    def __init__(self, path, stop_file=None):
        self.stop_file = stop_file
        self.gates = {}
        self.neighbors = frozenset()
        self.nonce = secrets.token_hex(12)
        self.shared = False
        self.path = path
        self.key = secrets.token_hex(24)
        self.samples = Samples()
        self.look = (0, {})
        self.pending = queue.Queue(8)
        self.closed = threading.Event()
        self.lock = threading.Lock()
        self.requests = deque()
        self.worker = threading.Thread(target=self.run, name="farm-ledger", daemon=True)
        self.worker.start()

    def paused(self):
        if self.stop_file is None:
            return False
        try:
            self.stop_file.lstat()
        except FileNotFoundError:
            return False
        except OSError:
            pass
        return True

    def notice(self, town):
        self.shared = town.get("status") == "ready" and not self.paused()
        self.neighbors = (
            frozenset(n["name"] for n in town.get("neighbors", [])) if self.shared else frozenset()
        )
        if not self.shared:
            self.gates = {}
        return dict(op="presence", nonce=self.nonce, live=self.shared)

    def withdraw(self):
        try:
            self.send(self.notice({}))
        except Exception:
            pass

    def observe(self, state):
        if self.closed.is_set():
            return
        try:
            self.pending.put_nowait(
                (self.notice(state.get("town", {})), self.samples.project(state))
            )
        except Exception:
            # Drop incomplete or backlogged intervals, never block the live sensor.
            self.samples.at = None

    def run(self):
        while not self.closed.is_set() or not self.pending.empty():
            try:
                q = self.pending.get(timeout=0.5)
            except queue.Empty:
                if self.shared and self.paused():
                    self.withdraw()
                continue
            try:
                if q is None:
                    break
                for part in q:
                    if (
                        part["op"] == "presence"
                        and part["live"]
                        and (not self.shared or self.paused())
                    ):
                        part = self.notice({})
                    reply = self.send(part)
                    if part["op"] == "observe" and reply.get("ok"):
                        self.look = (part["ts"], reply.get("look", {}))
            except Exception:
                pass
            finally:
                self.pending.task_done()

    def appearance(self, ts):
        when, data = self.look
        return data if 0 <= ts - when <= MAX_GAP else {}

    def close(self):
        if not self.closed.is_set():
            try:
                self.pending.put_nowait(None)
            except queue.Full:
                pass
            self.closed.set()
        self.worker.join(3.5)
        self.withdraw()

    def limit(self):
        with self.lock:
            now = time.monotonic()
            while self.requests and self.requests[0] <= now - 10:
                self.requests.popleft()
            if (
                len(self.requests) >= 80
                or len(self.requests) >= 20
                and self.requests[-20] > now - 1
            ):
                raise Reject("操作太快，稍等一下")
            self.requests.append(now)

    def browser(self, q):
        validate(q)
        known = self.samples.known
        if q["op"] == "dress":
            require(q["friend"] in known, "请选择在场的伙伴")
        if q["op"] == "bond":
            require(set(q["values"]) <= known, "成员已离开")
        if q["op"] in PLAZA_ACTIONS:
            require(self.shared and not self.paused(), "小镇共享已暂停")
        if "target" in q:
            require(
                self.shared and not self.paused() and self.gates.get(q["target"]) in self.neighbors,
                "邻居已经离开或共享已暂停",
            )
        result = self.send(q)
        if result["ok"] and "farm" in result:
            social = result["farm"].get("social")
            sharing = self.shared and not self.paused()
            if not sharing:
                result["farm"]["plaza"] = None
            if social:
                if not sharing:
                    social["live"] = False
                permitted = [
                    y for y in social["yards"] if social["live"] and y["name"] in self.neighbors
                ]
                self.gates = {y["target"]: y["name"] for y in permitted}
                social["yards"] = permitted
                for msg in social["letters"]:
                    if msg["target"] not in self.gates:
                        msg["target"] = ""
            else:
                self.gates = {}
            for key in ("outfits", "bonds"):
                fields = result["farm"][key]
                result["farm"][key] = {k: v for k, v in fields.items() if k in known}
        return result


class LocalLink(Link):
    """Reuse validation, queues and response filtering without opening another port."""

    def __init__(self, ledger, owner, *, neighbor=None):
        self.ledger = ledger
        self.owner = owner
        self.name = neighbor
        super().__init__(None)

    def notice(self, town):
        # A solo square needs a local lease. This ledger has no neighborhood
        # or listening socket, so the lease never leaves the player's process.
        return super().notice({"status": "ready"} if self.name is None and town else town)

    def send(self, data):
        try:
            if data["op"] == "presence":
                return self.ledger.social.pulse(self.owner, self.name or "player", data)
            return self.ledger.request(self.owner, data)
        except Reject as exc:
            return {"ok": False, "reason": str(exc)}
        except Exception as exc:
            raise RuntimeError("Game unavailable") from exc
