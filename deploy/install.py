"""Install a reviewed source checkout for systemd. Preview by default, write only with --stage or --apply."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import sys
import tempfile
import time

SOURCE = Path(__file__).resolve().parent.parent
SYSTEM = Path("etc/systemd/system")
APP = Path("opt/agent-town")
POLICY = Path("etc/agent-town/members.json")
SERVICES = ("agent-town.service", "agent-town-gateway.service", "agent-game.service")
STATION = "agent-weather.service"
UNITS = (*SERVICES, "agent-farm@.service")
SCRIPTS = (
    "server.py",
    "observe.py",
    "town.py",
    "gateway.py",
    "registry.py",
    "game_service.py",
    "game_link.py",
    "ledger.py",
    "neighborhood.py",
    "plaza.py",
    "reels.py",
    "weather.py",
)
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
    "life.js",
    "life.css",
    "breeze.png",
    "garden.js",
    "garden.css",
    "garden.png",
    "winter.png",
    "plaza.js",
    "plaza.css",
    "plaza.png",
    "post.js",
    "post.css",
    "post.png",
    "cinema.js",
    "cinema.css",
    "film.js",
    "gif.js",
)
ENDPOINTS = (
    Path("/run/agent-town/town.sock"),
    Path("/run/agent-town-gateway/http.sock"),
    Path("/run/agent-game/farm.sock"),
)

# Changed files in the published v2.0.0 installer, including the rendered unit variants.
V2 = {
    "agent-farm@.service": "36c8315444dd7bda2db87cdf99da7d482fbf9b04033308398a72b366476b123d",
    "agent-farm@.service.selected": "7f2084ed5ae57e5e7342ae2652fd210c76eb2b7d61518fed7850e37e5aa512d1",
    "agent-town-root-view.service": "dcb65b101c7d6182a560b9d89b9695457e5109759b16b51c00065385408cb50c",
    "observe.py": "2a0a3f13d5f35b3a74b467911b6fded2cd3dd2daa1189bd876a57a8c3152f9fe",
    "registry.py": "2c149409ce0f78be397d8364ecee5e02d674508ff9f649956cc0a9cd57ad232a",
    "root_farm.py": "7dbd47920dab0954d2b6dc6b357ed6f55d4f9a8ebf7540a294a77bf7809d72fc",
    "server.py": "1f72dbfd3301b04dbf1bb10626d8b08e1b925f9a2f222639eb375c2c85a71a3c",
    "web/app.js": "906c7b41a1a9933c6409bbbddb6fd5c2f95f8e51c7b484aa88ba5a884c48d20d",
    "web/demo.js": "b36882f2e9d5fdc703bd3ac2bc8717cf543dfbe172319b9bcccb9b703bd3b0aa",
    "web/index.html": "91fea80b1ac84c59b2ac80169f52e1133408f81e8c60649a0024c2be3139912a",
    "web/map.js": "4ec645977e616e3877944dcf54b7a82f94a76135f61241a0a2fcb2ed62e34c72",
    "web/town.js": "4fa5ba7ee1dd85b1af2c9ce884842c3ed4ac6090897288cfa0da01e1397a04fa",
}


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
    files[SYSTEM / STATION] = read_source("deploy/" + STATION)
    for name in UNITS:
        data = read_source("deploy/" + name)
        if accounts is not None:
            # The collector and all three account-aware services must agree on enrollment.
            mode = b" --members /etc/agent-town/members.json"
            if name in ("agent-town.service", "agent-game.service"):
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


def previous_files(files):
    """Identify the old installation without executing code from it."""
    mapping = {}
    for name, digest in V2.items():
        if name.endswith(".selected"):
            if POLICY not in files:
                continue
            name = name.removesuffix(".selected")
        rel = (SYSTEM if name.endswith(".service") else APP) / name
        if rel in files:
            mapping[rel] = digest
    return mapping


def preflight(root, files, *, upgrade=False):
    """Check the complete plan before creating any file or enabling a unit."""
    owner = os.getuid()
    known = previous_files(files) if upgrade else {}
    changes = {}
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
                or info.st_nlink != 1
            ):
                raise FileExistsError(f"不能覆盖非独占文件 {path}")
            previous = path.read_bytes()
            if previous != data:
                if known.get(rel) != hashlib.sha256(previous).hexdigest():
                    raise FileExistsError(f"文件已存在且不同，已停止以免覆盖 {path}")
                changes[rel] = previous
        elif upgrade and (rel in known or rel == POLICY or rel.name == "60-agent-town.conf"):
            raise FileNotFoundError(f"找不到原安装文件，升级需保留原有参与范围 {path}")
    base = root / APP
    if base.exists():
        allowed = {root / key for key in files} | {base / "web"}
        for path in base.rglob("*"):
            if path not in allowed:
                raise FileExistsError(f"检测到未受管理的内容 {path}")
    if upgrade and APP / "server.py" not in changes:
        raise ValueError("升级仅适用于原版 2.0.0，请核对安装版本")
    if root != Path("/"):
        return changes
    if (
        not Path("/run/systemd/system").is_dir()
        or not Path("/usr/lib/systemd/system/user@.service").is_file()
    ):
        raise RuntimeError("请在运行 systemd 的服务器上安装")
    dynamic = ["agent-game", "agent-weather"]
    if APP / "root_farm.py" in files:
        dynamic.append(VIEW)
    for service in dynamic:
        if existing(root / SYSTEM / (service + ".service")):
            continue
        paths = [
            Path("/run") / service,
            Path("/var/lib") / service,
            Path("/var/lib/private") / service,
        ]
        if any(existing(path) for path in paths):
            raise FileExistsError(f"已有同名目录，无法启用 {service}")
        if any(
            existing(Path(folder) / (service + ".service"))
            for folder in ("/usr/lib/systemd/system", "/run/systemd/system")
        ):
            raise FileExistsError(f"已有同名系统服务 {service}")
        try:
            pwd.getpwnam(service)
        except KeyError:
            pass
        else:
            raise RuntimeError(f"已有同名账号，无法使用独立的动态账号 {service}")
    if APP / "root_farm.py" in files:
        for name in (VIEW + ".socket", VIEW + ".service", "agent-farm@0.service"):
            if any(
                existing(Path(folder) / name)
                for folder in ("/usr/lib/systemd/system", "/run/systemd/system")
            ):
                raise FileExistsError(f"已存在同名系统服务 {name}")
        if existing(root / SYSTEM / "agent-farm@0.service") or pwd.getpwuid(0).pw_name != "root":
            raise RuntimeError("已有独立服务，或 UID 0 未命名为 root")
        if not existing(root / SYSTEM / (VIEW + ".service")) and existing(
            Path("/run") / (VIEW + ".sock")
        ):
            raise FileExistsError("已有同名的运行套接字")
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

    return changes


def replace_file(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        try:
            out.write(data)
            os.fchmod(out.fileno(), 0o644)
            out.flush()
            os.fsync(out.fileno())
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def write_files(root, files, changes=None):
    changes = changes or {}
    created, replaced = [], []
    try:
        for rel, data in files.items():
            path = root / rel
            path.parent.mkdir(mode=0o755, exist_ok=True, parents=True)
            if rel in changes:
                if path.is_symlink() or path.read_bytes() != changes[rel]:
                    raise FileExistsError(f"检查后文件发生变动 {path}")
                replace_file(path, data)
                replaced.append(rel)
            elif not existing(path):
                with path.open("xb") as out:
                    created.append((path, os.fstat(out.fileno())))
                    out.write(data)
                    os.fchmod(out.fileno(), 0o644)
    except BaseException:
        for rel in reversed(replaced):
            path = root / rel
            if not path.is_symlink() and path.read_bytes() == files[rel]:
                replace_file(path, changes[rel])
        for path, info in reversed(created):
            if existing(path) and os.path.samestat(info, path.lstat()):
                path.unlink()
        raise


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


def activate(accounts, *, include_root=False, upgrade=False):
    system("daemon-reload")
    system("enable", "--now", *SERVICES, STATION)
    if upgrade:
        system("restart", *SERVICES, STATION)
        if include_root:
            system("try-restart", VIEW + ".service")
    elif include_root:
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
        if (
            all(path.is_socket() for path in ENDPOINTS)
            and Path("/run/agent-weather/sky.json").is_file()
        ):
            break
        time.sleep(0.2)
    else:
        raise RuntimeError("共享服务未就绪，请检查登记、入口、经营与天气服务日志")
    for unit in (*SERVICES, STATION):
        system("is-active", "--quiet", unit)
    units = [
        f"agent-farm@{uid}.service"
        for uid in online_uids(include_root=include_root)
        if accounts is None or uid in accounts
    ]
    if upgrade:
        # Include hosted households whose last login ended while work continued.
        active = system(
            "list-units", "--no-legend", "--plain", "--state=active", "agent-farm@*.service"
        )
        for row in active.stdout.splitlines():
            match = re.match(r"^\s*agent-farm@(\d+)\.service\s", row)
            if not match:
                continue
            uid = int(match[1])
            if accounts is not None and uid not in accounts:
                continue
            if 1000 <= uid != 65534 or (include_root and uid == 0):
                units.append(f"agent-farm@{uid}.service")
        units = sorted(set(units))
    if units:
        system("restart" if upgrade else "start", *units)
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
    parser.add_argument("--upgrade", action="store_true", help="从原版 2.0.0 升级，保留原参与范围")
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
    print("登录时自动共享用户名、在线或托管状态与四项计数。")
    print("经营存档由小镇保存，匿名延时摄影最多保留七天。串门和摘菜需要各户主动开启。", flush=True)
    if args.upgrade:
        print("选用 2.0.0 升级模式。安装时将核对原文件和参与范围，重启农场服务。")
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
    changes = preflight(root, files, upgrade=args.upgrade)
    write_files(root, files, changes)
    if args.apply:
        activate(accounts, include_root=args.include_root, upgrade=args.upgrade)
    else:
        print(f"已在演练目录核对 {len(files)} 个文件，未操作系统服务。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit(f"安装未完成。{exc}")
