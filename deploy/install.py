"""Install a reviewed source checkout for systemd. Preview by default, write only with --stage or --apply."""

import argparse
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parent.parent
SYSTEM = Path("etc/systemd/system")
APP = Path("opt/agent-town")
POLICY = Path("etc/agent-town/members.json")
SERVICES = ("agent-town.service", "agent-town-gateway.service")
UNITS = (*SERVICES, "agent-farm@.service")
SCRIPTS = ("server.py", "observe.py", "town.py", "gateway.py", "registry.py")
WEB = (
    "index.html",
    "app.js",
    "demo.js",
    "style.css",
    "map.js",
    "town.js",
    "town.css",
    "workers.png",
    "places.png",
    "props.png",
    "sprout.svg",
)
ENDPOINTS = (Path("/run/agent-town/town.sock"), Path("/run/agent-town-gateway/http.sock"))


def command(*args, check=True):
    return subprocess.run(args, check=check, text=True, stdout=subprocess.PIPE, timeout=90)


def system(*args, check=True):
    return command("/usr/bin/systemctl", "--no-pager", *args, check=check)


def selected(names):
    if not names:
        return None
    result = {}
    for name in names:
        try:
            account = pwd.getpwnam(name)
        except KeyError as exc:
            raise ValueError(f"找不到系统账号 {name}") from exc
        uid = account.pw_uid
        if (
            uid < 1000
            or uid == 65534
            or account.pw_name != name
            or not re.fullmatch(r"[\w.@-]{1,64}\$?", name)
            or Path(account.pw_shell).name in {"false", "nologin"}
        ):
            raise ValueError(f"需要普通登录账号 {name}")
        result[uid] = name
    if len(result) > 512 or len(result) != len(names):
        raise ValueError("请选择最多 512 个互不重复的登录账号")
    return result


def read_source(name):
    path = SOURCE / name
    if not path.is_file() or path.resolve() != path:
        raise ValueError(f"找不到安装文件或文件是符号链接 {name}")
    return path.read_bytes()


VIEW = "agent-town-root-view"
ROOT_DROP = "70-root-reader.conf"


def payload(accounts, *, include_root=False):
    if include_root and accounts is not None:
        raise ValueError("root 需要与 --login-users 一起启用")
    files = {APP / name: read_source(name) for name in (*SCRIPTS, *("web/" + item for item in WEB))}
    if accounts is not None:
        files[POLICY] = json.dumps(accounts, ensure_ascii=False, sort_keys=True).encode()
    for name in UNITS:
        data = read_source("deploy/" + name)
        if accounts is not None:
            # Only the three services receive the same UID-to-login mapping.
            mode = b" --members /etc/agent-town/members.json"
            if name == "agent-town.service":
                data = data.replace(b" --login-users", mode)
            elif name == "agent-town-gateway.service":
                data = data.replace(b"http.sock\n", b"http.sock" + mode + b"\n")
            else:
                data = data.replace(b" --check-account\n", b" --check-account" + mode + b"\n")
        files[SYSTEM / name] = data
    if include_root:
        files[APP / "root_farm.py"] = read_source("root_farm.py")
        for name in (VIEW + ".socket", VIEW + ".service"):
            files[SYSTEM / name] = read_source("deploy/" + name)
        files[SYSTEM / "agent-farm@0.service.d" / ROOT_DROP] = read_source("deploy/" + ROOT_DROP)
        for service in SERVICES:
            lines = files[SYSTEM / service].splitlines()
            (start,) = (line for line in lines if line.startswith(b"ExecStart="))
            files[SYSTEM / f"{service}.d/70-root-login.conf"] = (
                b"[Service]\nExecStart=\n" + start + b" --include-root\n"
            )
    hook = read_source("deploy/60-agent-town.conf")
    for uid in accounts if accounts is not None else ("",):
        files[SYSTEM / f"user@{uid}.service.d/60-agent-town.conf"] = hook
    return files


def existing(path):
    return path.exists() or path.is_symlink()


def preflight(root, files):
    """Check the complete plan before creating any file or enabling a unit."""
    owner = os.getuid()
    for rel, data in files.items():
        path = root / rel
        for directory in path.parents:
            if directory == root:
                break
            if existing(directory):
                info = directory.lstat()
                if not stat.S_ISDIR(info.st_mode) or info.st_uid != owner or info.st_mode & 0o022:
                    raise PermissionError(f"不安全的安装目录 {directory}")
        if existing(path):
            info = path.lstat()
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_uid != owner
                or info.st_mode & 0o022
                or path.read_bytes() != data
            ):
                raise FileExistsError(f"文件已存在且不同，已停止以免覆盖 {path}")
    base = root / APP
    if base.exists():
        allowed = {root / key for key in files} | {base / "web"}
        for path in base.rglob("*"):
            if path not in allowed:
                raise FileExistsError(f"检测到未受管理的内容 {path}")
    if root != Path("/"):
        return
    if (
        not Path("/run/systemd/system").is_dir()
        or not Path("/usr/lib/systemd/system/user@.service").is_file()
    ):
        raise RuntimeError("请在运行 systemd 的服务器上安装")
    if APP / "root_farm.py" in files:
        for name in (VIEW + ".socket", VIEW + ".service", "agent-farm@0.service"):
            if any(
                existing(Path(folder) / name)
                for folder in ("/usr/lib/systemd/system", "/run/systemd/system")
            ):
                raise FileExistsError(f"已存在同名系统服务 {name}")
        if existing(root / SYSTEM / "agent-farm@0.service") or pwd.getpwuid(0).pw_name != "root":
            raise RuntimeError("已有独立服务，或 UID 0 未命名为 root")
        if not existing(root / SYSTEM / (VIEW + ".service")):
            if any(existing(Path("/run") / name) for name in (VIEW, VIEW + ".sock")):
                raise FileExistsError("已有同名的运行目录或套接字")
            try:
                pwd.getpwnam(VIEW)
            except KeyError:
                pass
            else:
                raise RuntimeError("已有同名账号，无法使用独立的动态账号")
    if not (root / SYSTEM / "agent-farm@.service").exists():
        for path in (
            Path("/etc/agent-town"),
            Path("/var/lib/agent-farm"),
            *(p.parent for p in ENDPOINTS),
        ):
            if existing(path):
                raise FileExistsError(f"发现已有目录，请核对旧安装 {path}")
        for unit in UNITS:
            if any(
                existing(Path(folder) / unit)
                for folder in ("/usr/lib/systemd/system", "/run/systemd/system")
            ):
                raise FileExistsError(f"发现已有服务 {unit}")
    if not (
        (root / SYSTEM / SERVICES[1]).exists()
        and system("is-active", "--quiet", SERVICES[1], check=False).returncode == 0
    ):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 8799))


def write_files(root, files):
    for rel, data in files.items():
        path = root / rel
        path.parent.mkdir(mode=0o755, exist_ok=True, parents=True)
        if not existing(path):
            with path.open("xb") as out:
                out.write(data)
                os.fchmod(out.fileno(), 0o644)


def online_uids(*, include_root=False):
    rows = system("list-units", "--no-legend", "--plain", "--state=active", "user@*.service")
    for line in rows.stdout.splitlines():
        match = re.match(r"^\s*user@([0-9]+)\.service\s", line)
        if not match:
            continue
        uid = int(match[1])
        if (uid < 1000 and not (include_root and uid == 0)) or uid == 65534:
            continue
        try:
            user = pwd.getpwuid(uid)
        except KeyError:
            continue
        if Path(user.pw_shell).name in {"false", "nologin"}:
            continue
        session = command(
            "/usr/bin/loginctl", "show-user", str(uid), "--property=State", "--value", check=False
        )
        if session.stdout.strip() in {"active", "online"}:
            yield uid


def activate(accounts, *, include_root=False):
    system("daemon-reload")
    system("enable", "--now", *SERVICES)
    if include_root:
        # Support adding the optional reader to an otherwise identical installation.
        for service in SERVICES:
            pid = system("show", "-p", "MainPID", "--value", service).stdout.strip()
            if (
                not pid.isdecimal()
                or pid == "0"
                or b"--include-root"
                not in (Path("/proc") / pid / "cmdline").read_bytes().split(b"\0")
            ):
                system("restart", service)
    for _ in range(60):
        if all(path.is_socket() for path in ENDPOINTS):
            break
        time.sleep(0.2)
    else:
        raise RuntimeError("共享服务未就绪，请查看 agent-town 与 agent-town-gateway 日志")
    for unit in SERVICES:
        system("is-active", "--quiet", unit)
    units = [
        f"agent-farm@{uid}.service"
        for uid in online_uids(include_root=include_root)
        if accounts is None or uid in accounts
    ]
    if units:
        system("start", *units)
    print(f"小镇登记服务和本地入口已启动，已检查 {len(units)} 个在线账号。", flush=True)
    print("参与者登录后会自动启动自己的农场，转发 8799 即可访问。", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Agent 小镇 · 需由管理员明确选择共享范围")
    scope = parser.add_mutually_exclusive_group(required=True)
    scope.add_argument("--user", action="append", help="仅加入指定登录账号，可重复")
    scope.add_argument("--login-users", action="store_true", help="所有普通登录账号自动加入")
    parser.add_argument(
        "--include-root", action="store_true", help="在全体模式下把 root 作为独立的一户"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stage", type=Path, help="在已有空目录中演练，不操作系统服务")
    mode.add_argument("--apply", action="store_true", help="安装服务并启用登录接入")
    args = parser.parse_args()
    if sys.version_info < (3, 11) or sys.platform != "linux":
        parser.error("需要 Linux 和 Python 3.11 或更高版本")
    if args.include_root and not args.login_users:
        parser.error("--include-root 需要 --login-users")
    accounts = selected(args.user)
    files = payload(accounts, include_root=args.include_root)
    if args.include_root:
        print("额外启用 root 农场，所有 UID 0 的登录共用一户。")
    print("共享范围", "全部普通登录账号" if accounts is None else f"指定的 {len(accounts)} 个账号")
    print("登录时自动共享用户名、在线或托管状态与四项计数。", flush=True)
    if not args.apply and args.stage is None:
        print("安装文件已核对。预览结束，未写入文件或启用服务。")
        return
    root = Path("/") if args.apply else args.stage
    if args.apply:
        if os.getuid() != 0 or os.geteuid() != 0:
            parser.error("安装系统服务需要管理员权限")
        os.environ["PATH"] = "/usr/sbin:/usr/bin:/sbin:/bin"
    elif (
        not os.getuid()
        or not root.is_absolute()
        or root.resolve(strict=True) != root
        or root.stat().st_uid != os.getuid()
        or not root.is_dir()
        or root.stat().st_mode & 0o022
    ):
        parser.error("请以普通账号指定本人独有的绝对演练目录")
    os.umask(0o022)
    preflight(root, files)
    write_files(root, files)
    if args.apply:
        activate(accounts, include_root=args.include_root)
    else:
        print(f"已在演练目录核对 {len(files)} 个文件，未操作系统服务。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit(f"安装未完成。{exc}")
