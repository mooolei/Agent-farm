"""Local read-only sensors. Only emit whitelisted fields, never tool inputs or outputs."""

import datetime as dt
import hashlib
import json
import os
import re
import sqlite3
import stat
import tempfile
import time
from collections import defaultdict
from pathlib import Path

HOME = Path.home().resolve()
BASE = Path(os.environ.get("XDG_STATE_HOME") or HOME / ".local/state") / "agent-farm"
UID = os.getuid()
CLOCK = os.sysconf("SC_CLK_TCK")
PAGE = os.sysconf("SC_PAGE_SIZE")
CODEX = HOME / ".codex"
CLAUDE = HOME / ".claude"
ITEMS = {
    "reasoning": "思考中",
    "commandExecution": "执行命令",
    "fileChange": "编写代码",
    "agentMessage": "撰写回复",
    "userMessage": "收到消息",
    "imageGeneration": "绘制素材",
    "imageView": "查看图片",
    "collabToolCall": "调度子任务",
    "webSearch": "检索资料",
    "mcpToolCall": "调用工具",
    "dynamicToolCall": "调用工具",
    "contextCompaction": "整理上下文",
    "plan": "规划任务",
    "requestUserInput": "等待回复",
    "enteredReviewMode": "开始审查",
}
TOOLS = {
    "Bash": "执行命令",
    "Write": "编写代码",
    "Edit": "编写代码",
    "Read": "读取文件",
    "Grep": "检索代码",
    "Glob": "查找文件",
    "Task": "调度子任务",
    "Agent": "调度子任务",
    "AskUserQuestion": "等待回复",
    "ExitPlanMode": "等待确认",
    "SubagentHandback": "交回任务",
}
SAFE_ID = re.compile("[a-zA-Z0-9_-]{4,100}").fullmatch


def private(path, directory=False):
    """Reject foreign, symlinked or redirected sources under the owner's home."""
    try:
        if not path.is_relative_to(HOME) or path.resolve(strict=True) != path:
            return False
        info = path.stat()
        return info.st_uid == UID and (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode)
    except (OSError, RuntimeError):
        return False


def key(kind, raw):
    return hashlib.sha256(f"{kind}/{raw}".encode()).hexdigest()[:16]


def project(path=""):
    """Use one directory label, never a path or a guess based on conversation text."""
    if not isinstance(path, str) or not path.startswith("/"):
        return "日常工作"
    folder = Path(path)
    if folder in (HOME, Path("/"), Path("/tmp"), Path("/home"), Path("/var/tmp")):
        return "日常工作"
    parts = folder.parts
    for i in range(len(parts) - 2, 0, -1):
        if parts[i] in {"projects", "workspaces", "repos", "code", "src"}:
            folder = Path(parts[i + 1])
            break
    name = folder.name
    if not name or name.startswith(".") or not re.fullmatch(r"[\w. -]{1,48}", name):
        return "日常工作"
    return name


def safe_title(name):
    if (
        not isinstance(name, str)
        or not name
        or len(name) > 64
        or re.search(
            r"(?i)secret|password|token[=:]|密码|密钥|[A-Za-z0-9_-]{28,}|https?://|[\n@/]", name
        )
    ):
        return ""
    return name.strip()


def member(
    kind,
    raw,
    proj,
    state,
    action,
    start,
    last,
    events,
    source,
    *,
    parent="",
    title="",
    tokens=None,
    done=0,
):
    return dict(
        id=key(kind, raw),
        kind=kind,
        project=proj,
        state=state,
        action=action,
        start=int(start or last),
        last=int(last),
        events=events[:6],
        source=source,
        parent=parent,
        title=title or action,
        tokens=tokens,
        done=done,
    )


def read_db(name):
    path = CODEX / name
    if not private(path) or any(
        p.is_symlink() or (p.exists() and not private(p))
        for p in (Path(str(path) + x) for x in ("-wal", "-shm"))
    ):
        raise OSError("unavailable local index")
    con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.4)
    con.execute("PRAGMA query_only=ON")
    con.execute("PRAGMA temp_store=MEMORY")
    con.row_factory = sqlite3.Row
    return con


def codex_state(status, pending, age, live):
    if status == "inProgress":
        if pending in (
            "waitingForInput",
            "requestUserInput",
            "waitingForApproval",
            "requiresAction",
        ):
            return "wait"
        return "work" if live and age < 900 else "unknown"
    return {"completed": "idle", "interrupted": "idle", "failed": "error"}.get(status, "unknown")


def codex(locks, now, midnight, show_names=False):
    from contextlib import closing

    with (
        closing(read_db("state_5.sqlite")) as db,
        closing(read_db("thread_history_1.sqlite")) as hist,
    ):
        clauses = ",".join("?" for _ in locks) or "NULL"
        label = "t.name" if show_names else "NULL"
        threads = db.execute(
            f"""SELECT t.id,t.cwd,t.tokens_used,{label} AS name,t.updated_at,
            e.parent_thread_id AS parent,t.source
            FROM threads t LEFT JOIN thread_spawn_edges e ON t.id=e.child_thread_id
            WHERE t.archived=0 AND (t.id IN ({clauses}) OR t.updated_at>?)
            ORDER BY t.created_at""",
            (*locks, now - 180),
        ).fetchall()
        result = []
        for t in threads:
            ident = t["id"]
            if "guardian" in (t["source"] or "") or not SAFE_ID(ident):
                continue
            turn = hist.execute(
                """SELECT status, started_at, completed_at, turn_id FROM thread_turns
                WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1""",
                (ident,),
            ).fetchone()
            if not turn:
                continue
            live = ident in locks
            if not live and turn["status"] != "inProgress":
                continue
            # No conversation text, reasoning content, tool arguments or outputs are selected.
            rows = hist.execute(
                """SELECT item_type, created_at_ms,completed_at_ms,
                CASE WHEN item_type IN ('commandExecution','mcpToolCall','dynamicToolCall','fileChange')
                THEN json_extract(item_json,'$.status') END AS state,
                CASE WHEN item_type='commandExecution' THEN json_extract(item_json,'$.cwd') END AS cwd
                FROM thread_items WHERE thread_id=? AND turn_id=?
                ORDER BY rollout_ordinal DESC LIMIT 10""",
                (ident, turn["turn_id"]),
            ).fetchall()
            last = max(
                [turn["completed_at"] or turn["started_at"] or t["updated_at"]]
                + [int((r["completed_at_ms"] or r["created_at_ms"] or 0) / 1000) for r in rows]
            )
            age = now - last
            if not live and age > 150:
                continue
            pending = next(
                (r["state"] or r["item_type"] for r in rows if not r["completed_at_ms"]), None
            )
            state = codex_state(turn["status"], pending, age, live or bool(t["parent"]))
            events = []
            for row in rows:
                text = ITEMS.get(row["item_type"], "调用工具")
                if row["state"] == "failed":
                    text += "失败"
                if not events or events[-1][1] != text:
                    events.append([int((row["created_at_ms"] or 0) / 1000), text])
            action = events[0][1] if events else "处理任务"
            if state == "idle":
                action = "本轮完成" if turn["status"] == "completed" else "本轮已停"
            elif state == "error":
                action = "本轮失败"
            elif state == "unknown":
                action = "缺少近期活动"
            elif state == "wait":
                action = "等待确认" if pending == "waitingForApproval" else "等待回复"
            elif age > 60:
                action = "等待工具" if pending else "等待更新"
            if state != "work":
                events.insert(0, [last, action])
            title = safe_title(t["name"])
            proj = project(t["cwd"])
            if proj == "日常工作":
                proj = next(
                    (project(r["cwd"]) for r in rows if project(r["cwd"]) != "日常工作"),
                    "日常工作",
                )
            parent = key("Codex", t["parent"]) if t["parent"] else ""
            done = hist.execute(
                """SELECT count(*) FROM thread_turns WHERE thread_id=?
                AND status='completed' AND completed_at>=?""",
                (ident, midnight),
            ).fetchone()[0]
            result.append(
                member(
                    "Codex",
                    ident,
                    proj,
                    state,
                    action,
                    turn["started_at"],
                    last,
                    events,
                    "线程锁 · 本轮事件" if live else "近期线程事件",
                    parent=parent,
                    title=title,
                    tokens=t["tokens_used"],
                    done=done,
                )
            )
            # Opaque completion evidence, discarded before publishing the HTTP snapshot.
            if turn["turn_id"]:
                result[-1]["round"] = key("turn", str(ident) + "/" + str(turn["turn_id"]))
            if turn["status"] == "completed" and turn["completed_at"] and live:
                result[-1]["confirmed"] = int(turn["completed_at"])
        return result


def seconds(t):
    if isinstance(t, (float, int)):
        return int(t / 1000) if t > 1e11 else int(t)
    try:
        return int(dt.datetime.fromisoformat(t).timestamp())
    except (ValueError, TypeError, OverflowError):
        return 0


def tail_events(path, stamp, proof=False):
    """Only keep event types and timestamps from the end of a Claude transcript."""
    events = []
    ended = False
    confirmed = None
    with path.open("rb") as f:
        if stamp.st_size > 98304:
            f.seek(-98304, 2)
            f.readline(98304)
        lines = f.read(98304).splitlines()
    for line in reversed(lines):
        try:
            row = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if not isinstance(row, dict):
            continue
        when = seconds(row.get("timestamp"))
        if not when:
            continue
        typ = row.get("type")
        msg = row.get("message") or {}
        if not isinstance(msg, dict):
            continue
        body = msg.get("content")
        cells = [c for c in body if isinstance(c, dict)] if isinstance(body, list) else []
        tool = next((c.get("name") for c in cells if c.get("type") == "tool_use"), None)
        if (
            proof
            and not confirmed
            and typ == "assistant"
            and msg.get("stop_reason") == "end_turn"
            and not row.get("isApiErrorMessage")
            and not row.get("error")
            and (not events or events[0][1] == "本轮完成")
        ):
            confirmed = (when, key("end", str(row.get("uuid") or msg.get("id") or when)))
        if (
            tool == "SubagentHandback"
            or msg.get("stop_reason") == "end_turn"
            or row.get("subtype") == "turn_duration"
        ):
            text = "本轮完成"
            if not events or (len(events) == 1 and events[0][1] == "工具返回"):
                ended = True
        elif typ == "api-request":
            text = "等待模型"
        elif typ == "user":
            text = "工具返回" if any(c.get("type") == "tool_result" for c in cells) else "收到消息"
        elif typ == "assistant":
            text = (
                TOOLS.get(tool, "调用工具")
                if isinstance(tool, str) and tool
                else ("思考中" if any(c.get("type") == "thinking" for c in cells) else "撰写回复")
            )
        elif typ == "system" and row.get("subtype") == "api_error":
            text = "请求出错"
        else:
            continue
        if not events or events[-1][1] != text:
            events.append([when, text])
        if len(events) >= 6:
            break
    return (events, ended, confirmed) if proof else (events, ended)


def claude_state(status, age, action, ended, sub):
    if not sub and status in (
        "waiting",
        "waiting_for_input",
        "permission",
        "requires_action",
        "waiting_for_permission",
    ):
        return "wait", "等待确认"
    if not sub and status == "idle":
        return "idle", "本轮完成" if ended else "休息中"
    if ended:
        return "idle", "本轮完成"
    if action in ("等待确认", "等待回复"):
        return "wait", action
    if status == "error" or action == "请求出错":
        return "error", "请求出错"
    if age > (150 if sub else 600) or status not in ("busy", "running", "working"):
        return "unknown", "活动待确认"
    return "work", action


class Claude:
    def __init__(self, show_names=False):
        self.cache = {}
        self.show_names = show_names

    def one(self, meta, path, now, parent=""):
        sub = bool(parent)
        stamp = path.stat() if private(path) else None
        if sub and (not stamp or now - stamp.st_mtime > 600):
            return
        title = safe_title(meta.get("name")) if self.show_names else ""
        if sub:
            title = ""
            marker = path.with_suffix(".meta.json")
            if private(marker) and marker.stat().st_size <= 16384:
                child_info = json.loads(marker.read_bytes())
                if not isinstance(child_info, dict):
                    return
                if self.show_names:
                    title = safe_title(child_info.get("description"))
                if child_info.get("finished") is True:
                    return
        events, ended, confirmed = [], False, None
        if stamp:
            tag = (stamp.st_ino, stamp.st_mtime_ns, stamp.st_size)
            if path not in self.cache or tag != self.cache[path][0]:
                self.cache[path] = (tag, tail_events(path, stamp, proof=True))
            events, ended, confirmed = self.cache[path][1]
        at = seconds(meta.get("statusUpdatedAt")) or seconds(meta.get("updatedAt")) or now
        last = int(stamp.st_mtime) if stamp else at
        if not sub and at > last + 1:
            ended = False
            last = at
        state, action = claude_state(
            "busy" if sub else meta.get("status"),
            now - last,
            events[0][1] if events else "处理任务",
            ended,
            sub,
        )
        if sub and state == "idle":
            return
        ident = meta["sessionId"] + ("/" + path.stem if sub else "")
        start = min(last, int(stamp.st_ctime)) if sub else min(last, at)
        if sub and events:
            start = min(start, events[-1][0])
        item = member(
            "Claude",
            ident,
            project(meta.get("cwd", "")),
            state,
            action,
            start,
            last,
            events,
            "子任务日志 · 估计" if sub else "进程 · 会话事件",
            parent=parent,
            title=title or ("Claude 子任务" if sub else ""),
        )

        if confirmed and ended and state == "idle" and meta.get("status") != "error":
            item["confirmed"], item["round"] = confirmed
        return item

    def collect(self, processes, now):
        result = []
        if len(self.cache) > 800:
            self.cache.clear()
        root = CLAUDE / "sessions"
        if not private(root, True):
            if any(p["comm"].startswith("claude") for p in processes.values()):
                raise OSError("no owned session registry")
            return []
        for pid, p in processes.items():
            if not p["comm"].startswith("claude"):
                continue
            path = root / f"{pid}.json"
            if not private(path):
                continue
            try:
                meta = json.loads(path.read_bytes())
                sid = meta["sessionId"]
                if (
                    meta.get("pid") != pid
                    or str(meta.get("procStart")) != str(p["start"])
                    or not SAFE_ID(sid)
                ):
                    continue
                folder = CLAUDE / "projects" / re.sub("[^a-zA-Z0-9]", "-", meta["cwd"])
                main = self.one(meta, folder / (sid + ".jsonl"), now)
                result.append(main)
                children = folder / sid / "subagents"
                if private(children, True):
                    for child in children.glob("agent-*.jsonl"):
                        try:
                            item = self.one(meta, child, now, main["id"])
                            if item:
                                result.append(item)
                        except (OSError, ValueError, TypeError, KeyError):
                            continue
            except (OSError, ValueError, TypeError, KeyError):
                continue
        return result


def owned_process(path, uid=UID):
    if path.stat().st_uid != uid:
        return
    raw = (path / "stat").read_text(errors="replace")
    info = raw.rsplit(")", 1)[1].split()
    if info[0] == "Z":
        return
    # Cross-check real, effective, saved and filesystem uid before reading any activity.
    uid_line = next(
        (s for s in (path / "status").read_text().splitlines() if s.startswith("Uid:")), ""
    )
    if uid_line.split()[1:] != [str(uid)] * 4:
        return
    if uid == 0:
        from root_farm import root_session

        if not root_session(path):
            return
    return dict(
        comm=raw[raw.index("(") + 1 : raw.rindex(")")],
        parent=int(info[1]),
        start=int(info[19]),
        ticks=int(info[11]) + int(info[12]),
        rss=int(info[21]) * PAGE,
        io=0,
    )


def child_root(pid, processes, candidates):
    root = pid
    seen = set()
    while pid in processes and pid not in seen:
        seen.add(pid)
        pid = processes[pid]["parent"]
        if pid in candidates:
            root = pid
    return root


def job_name(argv, cwd, comm, intensive=False):
    if not argv:
        return
    if comm.startswith("python") or comm in ("Rscript", "julia", "torchrun"):
        args = argv[1:]
        for index, arg in enumerate(args):
            if arg == "-m":
                script = args[index + 1] if index + 1 < len(args) else ""
                break
            if arg in ("-c", "-"):
                if not intensive:
                    return
                script = "Python"
                break
            if not arg.startswith("-"):
                script = arg
                break
        else:
            return
    else:
        script = argv[0]
    name = Path(script).name
    if not re.fullmatch(r"[\w.-]{1,72}", name):
        return
    if re.search(
        r"(dashboard|supervisor|server|(?:^|[._-])(?:service|daemon|registry|gateway)(?:[._-]|$)|http\.|uvicorn|gunicorn|jupyter|ipykernel|multiprocessing|unittest|pytest|browser|^start\.|^demo|^switch_|bridge\.py|^web\.|^app\.)",
        name,
        re.I,
    ):
        return
    folder = Path(cwd)
    if ".." in folder.parts or (
        folder.is_relative_to(HOME)
        and any(part.startswith(".") for part in folder.relative_to(HOME).parts)
    ):
        return
    proj = project(cwd)
    if proj == "日常工作":
        return
    if not intensive and not re.search(
        "train|render|encode|torch|simulat|eval|run_|compute|worker|batch|fit_|process|build_|extract|predict|pipeline|convert|export",
        name,
        re.I,
    ):
        return
    return name, proj


def process_activity(previous, now):
    procs = {}
    locks = set()
    tasks = {}
    extra = []
    gpu_pids = set()
    uptime = float(Path("/proc/uptime").read_text().split()[0])
    for entry in os.scandir("/proc"):
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        root = Path(entry.path)
        try:
            record = owned_process(root)
            if not record:
                continue
            procs[pid] = record
            comm = record["comm"]
            age = uptime - record["start"] / CLOCK
            start = int(now - age)
            try:
                record["io"] = sum(
                    int(x.split()[1])
                    for x in (root / "io").read_text().splitlines()
                    if x.startswith(("read_bytes:", "write_bytes:"))
                )
            except OSError:
                pass
            if (
                comm in ("codex", "codex-app-serve")
                or comm.startswith(("python", "torch", "cuda"))
                or comm in ("julia", "Rscript")
            ):
                for fd in (root / "fd").iterdir():
                    try:
                        target = os.readlink(fd)
                    except OSError:
                        continue
                    if (
                        comm.startswith("codex")
                        and target.startswith(str(CODEX / "thread-writer-locks") + "/")
                        and target.endswith(".lock")
                    ):
                        tid = Path(target).stem
                        if SAFE_ID(tid):
                            locks.add(tid)
                    elif re.fullmatch(r"/dev/nvidia[0-9]+", target):
                        gpu_pids.add(pid)
                        break
            if age < 5 or not (
                comm.startswith(("python", "gemini"))
                or comm in ("node", "Rscript", "torchrun", "julia")
                or re.search(r"train|render|encode|compute", comm, re.I)
            ):
                continue
            with (root / "cmdline").open("rb") as stream:
                argv = stream.read(1024).decode(errors="replace").rstrip("\0").split("\0")
            try:
                cwd = os.readlink(root / "cwd")
            except PermissionError:
                if UID != 0:
                    raise
                # A capability-free reader may not inspect another process's cwd.
                cwd = str(HOME)
            if comm.startswith("gemini") or (
                comm == "node" and any("gemini-cli/" in a for a in argv[:2])
            ):
                extra.append(
                    member(
                        "Gemini",
                        str(pid) + "-" + str(record["start"]),
                        project(cwd),
                        "unknown",
                        "仅检测到进程",
                        start,
                        start,
                        [[start, "进程启动"]],
                        "进程 · 无事件源",
                    )
                )
            elif comm != "node":
                prev = previous.get(pid, {})
                intensive = age >= 15 and record["ticks"] / CLOCK / age > 0.5
                record["intensive"] = intensive or (
                    prev.get("start") == record["start"] and prev.get("intensive", False)
                )
                if job := job_name(argv, cwd, comm, record["intensive"]):
                    tasks[pid] = (job, start)
        except (OSError, ValueError, IndexError):
            continue
    if UID == 0:
        from root_farm import writer_locks

        candidates = {str(pid) for pid, p in procs.items() if p["comm"].startswith("codex")}
        locks.update(
            tid for tid in writer_locks(candidates, CODEX / "thread-writer-locks") if SAFE_ID(tid)
        )
    totals = {"cores": 0, "rss": 0, "io": 0, "gpu": len(gpu_pids), "processes": len(procs)}
    groups = defaultdict(list)
    for pid, p in procs.items():
        old = previous.get(pid)
        if old and old["start"] == p["start"] and now > old["time"]:
            totals["cores"] += max(0, p["ticks"] - old["ticks"]) / CLOCK / (now - old["time"])
            totals["io"] += max(0, p["io"] - old["io"]) / (now - old["time"]) / 1048576
        p["time"] = now
        totals["rss"] += p["rss"] / 1073741824
        if tasks:
            head = child_root(pid, procs, tasks)
            if head in tasks:
                groups[head].append(pid)
    for pid, group in groups.items():
        (name, proj), start = tasks[pid]
        obj = member(
            "计算",
            str(pid) + "-" + str(procs[pid]["start"]),
            proj,
            "job",
            "计算进程存活",
            start,
            now,
            [[start, "启动计算"]],
            "进程树 · 规则识别",
            title=name,
        )
        obj.update(pid=pid, workers=len(group), gpu=bool(gpu_pids.intersection(group)))
        extra.append(obj)
    return procs, locks, extra, {k: round(v, 2) for k, v in totals.items()}


class Journal:
    """Stable local numbers. Persist observed daily totals, without titles or commands."""

    def __init__(self, path):
        self.path = path
        self.saved = 0
        self.prev = {}
        self.data = {"ids": {}, "counts": {}, "day": "", "stats": {}}
        if path.exists() or path.is_symlink():
            if path.is_symlink() or path.stat().st_uid != UID or not path.is_file():
                raise PermissionError("Untrusted state file")
            self.data = json.loads(path.read_text())

    def update(self, items, now):
        day = dt.datetime.fromtimestamp(now).date().isoformat()
        d = self.data
        if d["day"] != day:
            d.update(day=day, stats={})
            self.prev = {}
        changed = False
        for m in items:
            ident = m["id"]
            prefix = "子" + m["kind"] if m["parent"] else m["kind"]
            if ident not in d["ids"]:
                n = d["counts"].get(prefix, 0) + 1
                d["counts"][prefix] = n
                d["ids"][ident] = f"{prefix}-{n:02d}"
                changed = True
            m["name"] = d["ids"][ident]
            row = d["stats"].setdefault(ident, dict(work=0, idle=0, done=0, late=0, tokens=None))
            previous = self.prev.get(ident)
            if previous:
                end, old, oldtokens = previous
                gap = max(0, int(now) - int(end))
                if gap <= 20:
                    if old in ("work", "idle"):
                        row[old] += gap
                    if old == "work" and dt.datetime.fromtimestamp(end).hour in (
                        22,
                        23,
                        0,
                        1,
                        2,
                        3,
                        4,
                        5,
                        6,
                    ):
                        row["late"] += gap
                    if old == "work" and m["state"] == "idle" and m["action"] == "本轮完成":
                        row["done"] += 1
                    if oldtokens is not None and m["tokens"] is not None:
                        row["tokens"] = (row["tokens"] or 0) + max(0, m["tokens"] - oldtokens)
            if m["kind"] == "Codex":
                row["done"] = m["done"]
            m["today"] = row.copy()
            self.prev[ident] = (now, m["state"], m.pop("tokens"))
        for m in items:
            if m["parent"]:
                m["owner"] = d["ids"].get(m["parent"], "父会话已离线")
        if changed or now - self.saved > 30:
            self.save()
            self.saved = now
        return [
            dict(name=d["ids"][i], id=i, **data)
            for i, data in d["stats"].items()
            if not d["ids"][i].startswith("计算-")
        ]

    def save(self):
        with tempfile.NamedTemporaryFile("w", dir=self.path.parent, delete=False) as out:
            json.dump(self.data, out, ensure_ascii=False)
        os.replace(out.name, self.path)


class Observer:
    def __init__(self, *, show_names=False, state_dir=BASE):
        if UID == 0:
            from root_farm import limited_reader

            if not limited_reader():
                raise PermissionError("Use the restricted systemd reader")
        if os.geteuid() != UID:
            raise PermissionError("Run as a regular user")
        state_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
        if (
            state_dir.is_symlink()
            or state_dir.stat().st_uid != UID
            or state_dir.stat().st_mode & 0o022
        ):
            raise PermissionError("Use a private state directory")
        self.show_names = show_names
        self.previous = {}
        self.claude = Claude(show_names)
        self.journal = Journal(state_dir / "members.json")
        self.projects = {}
        self.script_numbers = {}
        self.next_script = 1

    def labels(self, items):
        if self.show_names:
            return
        # Assign stable numbers without saving folder names in the journal.
        plots = self.journal.data.setdefault("plots", {})
        active_scripts = {}
        for m in items:
            if m.get("state") == "job":
                # Only the anonymous label leaves this process. Forget it when
                # the last instance of this script in this plot exits.
                script = (m["project"], m["title"])
                if script not in self.script_numbers:
                    self.script_numbers[script] = self.next_script
                    self.next_script += 1
                active_scripts[script] = self.script_numbers[script]
                m["scriptLabel"] = f"脚本 {active_scripts[script]:02d}"
            m["title"] = m["action"]
            m.pop("pid", None)
            if m["project"] != "日常工作":
                number = plots.setdefault(key("plot", m["project"]), len(plots) + 1)
                m["project"] = f"分区 {number:02d}"
        self.script_numbers = active_scripts

    def take(self):
        now = time.time()
        midnight = (
            dt.datetime.fromtimestamp(now)
            .replace(hour=0, minute=0, second=0, microsecond=0)
            .timestamp()
        )
        procs, locks, items, resources = process_activity(self.previous, now)
        self.previous = procs
        warnings = []
        for name, reader, args in [
            ("Codex", codex, (locks, now, midnight, self.show_names)),
            ("Claude", self.claude.collect, (procs, now)),
        ]:
            if name == "Codex" and not CODEX.exists() and not locks:
                continue
            try:
                items.extend(reader(*args))
            except (sqlite3.Error, OSError, ValueError, TypeError, KeyError, IndexError) as exc:
                warnings.append(name + " 采集暂不可用")
                print(name, type(exc).__name__, flush=True)
        # Resume/attach can briefly expose the same Claude session under two PIDs.
        items = list({m["id"]: m for m in items}.values())
        for m in items:
            if m["project"] == "日常工作" and m["id"] in self.projects:
                m["project"] = self.projects[m["id"]]
            self.projects[m["id"]] = m["project"]
        for m in items:
            if m["parent"] and m["project"] == "日常工作":
                m["project"] = self.projects.get(m["parent"], "日常工作")
        self.projects = {m["id"]: m["project"] for m in items}
        self.labels(items)
        ranks = self.journal.update(items, now)
        return dict(
            ts=int(now),
            members=items,
            resources=resources,
            warnings=warnings,
            ranks=ranks,
            showNames=self.show_names,
            offset=int(dt.datetime.fromtimestamp(now).astimezone().utcoffset().total_seconds()),
        )
