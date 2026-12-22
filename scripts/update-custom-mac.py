"""Build and update only the local Apple silicon OpenBot Custom installation."""

import argparse
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
NAME = "OpenBot Custom"
BUNDLE = NAME + ".app"
APP = Path("/Applications") / BUNDLE
EXECUTABLE = APP / "Contents/MacOS" / NAME
SUPPORT = Path.home() / "Library/Application Support"
PROFILE = SUPPORT / NAME
WORKSPACE = Path.home() / NAME
BACKUPS = SUPPORT / (NAME + " Backups")
OUTPUT = ROOT / "dist/custom-update"
BUILD = OUTPUT / "mac-arm64" / BUNDLE
ASAR = Path("Contents/Resources/app.asar")
TEAM = "openbot-team-server-v2.json"
MARKER = "openbot-run-marker-v1.json"


def require(condition, problem):
    if not condition:
        raise RuntimeError(problem)


def run(*args, **kwargs):
    return subprocess.run(args, check=True, cwd=ROOT, **kwargs)


def output(*args):
    return run(*args, stdout=subprocess.PIPE, text=True).stdout


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def verify_app(app):
    require(app.is_dir() and not app.is_symlink(), "Expected a regular Custom bundle")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    require(info.get("CFBundleIdentifier") == "app.openbot.custom.desktop"
            and info.get("CFBundleExecutable") == NAME and info.get("CFBundleName") == NAME
            and not info.get("CFBundleURLTypes"), "Incorrect Custom bundle identity or URL handlers")
    require(not (app / "Contents/Resources/app-update.yml").exists(), "Unexpected upstream updater")
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", app)
    run(ROOT / ".local/toolchain/bin/node", "-e", """
const asar = require('@electron/asar');
const file = process.argv[1];
const meta = JSON.parse(asar.extractFile(file, 'package.json'));
const main = asar.extractFile(file, 'out/main/index.js').toString();
if (meta.productName !== 'OpenBot Custom' || meta.name !== 'openbot-custom' ||
    !main.includes('OpenBot Custom') || !main.includes('app.openbot.custom.desktop')) process.exit(1);
""", app / ASAR)
    return digest(app / ASAR)


def build():
    environment = dict(os.environ, DEVELOPER_DIR="/Applications/Xcode.app/Contents/Developer",
                       TZ="UTC", CSC_IDENTITY_AUTO_DISCOVERY="false")
    launcher = ROOT / ".local/dev"
    require(launcher.exists(), "Set up the local project toolchain first")
    require(OUTPUT.resolve() == OUTPUT, "Build output must not point elsewhere")
    for task in ("typecheck:renderer", "voice:prepare-runtime", "prepare:remote-desktop-runtime",
                 "verify:remote-desktop-runtime", "prepare:cua-driver", "build"):
        print("Running", task, flush=True)
        run(launcher, task, env=environment)
    run(launcher, "electron-builder", "--mac", "--dir", "--arm64", "--publish", "never",
        "--config", "electron-builder.custom.cjs", "--config.directories.output=dist/custom-update",
        env=environment)
    print("Verified signed Custom build", verify_app(BUILD), flush=True)


def swap(left, right):
    rename = ctypes.CDLL(None, use_errno=True).renamex_np
    rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    rename_swap = 0x00000002
    if rename(os.fsencode(left), os.fsencode(right), rename_swap):
        raise OSError(ctypes.get_errno(), "Could not exchange directories atomically")


def files(root):
    result = {}
    for path in root.rglob("*"):
        key = path.relative_to(root)
        if path.is_symlink():
            result[key] = ("link", os.readlink(path))
        elif path.is_file():
            result[key] = ("file", digest(path))
        elif path.is_dir():
            result[key] = ("directory",)
        else:
            require(path.is_socket(), "Unsupported file in backup")
    return result


def copy_verified(source, target):
    def sockets(folder, names):
        return [name for name in names if not (Path(folder) / name).is_symlink()
                and (Path(folder) / name).is_socket()]

    require(source.is_dir() and source.resolve() == source, "Unexpected profile or workspace location")
    shutil.copytree(source, target, symlinks=True, ignore=sockets)
    require(files(source) == files(target), "Backup mismatch")


def state(profile, idle=False, offline=False):
    database = profile / "openbot.db"
    require(database.is_file() and not database.is_symlink(), "Missing local database")
    require((profile / TEAM).is_file() and not (profile / TEAM).is_symlink(), "Missing local server file")
    team = json.loads((profile / TEAM).read_bytes())
    servers = {(host["serverId"], host["publicKey"]) for host in team["hosts"]}
    require(servers, "No configured Custom server")
    keys = {"servers": servers}
    mode = "?mode=ro"
    if offline:
        for suffix in ("-wal", "-journal"):
            sidecar = profile / (database.name + suffix)
            require(not sidecar.exists() or sidecar.stat().st_size == 0,
                    "Database still has a transaction log. Reopen Custom and quit cleanly first.")
        mode += "&immutable=1"
    with closing(sqlite3.connect(database.as_uri() + mode, uri=True)) as db:
        db.execute("BEGIN")
        if idle:
            require(not db.execute("SELECT 1 FROM projection_threads WHERE active_turn_id IS NOT NULL LIMIT 1").fetchone(),
                    "A Custom agent is busy. Retry after its turn ends.")
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Database check failed")
        for table, columns in (("agents", "agent_id, thread_id"), ("threads", "thread_id"),
                               ("thread_messages", "thread_id, message_id"),
                               ("agent_memories", "agent_id, memory_id")):
            keys[table] = set(db.execute(f"SELECT {columns} FROM projection_{table}"))
    return keys


def check_retained(before, after):
    for kind in before:
        require(before[kind] <= after[kind], f"Missing {kind} after launch")
    print("Retained", {key: len(entries) for key, entries in before.items()}, flush=True)


def process_list():
    result = {}
    for line in output("/bin/ps", "-ax", "-o", "pid=,ppid=,comm=").splitlines():
        fields = line.strip().split(None, 2)
        if len(fields) == 3:
            result[int(fields[0])] = (int(fields[1]), fields[2])
    return result


def custom_pid():
    processes = process_list()
    matches = [pid for pid, (_, path) in processes.items() if path == str(EXECUTABLE)]
    require(len(matches) <= 1, "Multiple Custom processes. Close additional servers first.")
    parent = os.getpid()
    while parent in processes and parent > 1:
        require(parent not in matches, "Run the updater outside the Custom app it will quit")
        parent = processes[parent][0]
    return matches[0] if matches else None


def stopped():
    return not any(path.startswith(str(APP) + "/") for _, path in process_list().values())


def wait_for(condition, seconds, error):
    deadline = time.monotonic() + seconds
    while not condition():
        require(time.monotonic() < deadline, error)
        time.sleep(0.5)


def marker():
    return json.loads((PROFILE / MARKER).read_bytes())


def owns_profile(pid):
    lock = PROFILE / "SingletonLock"
    return lock.is_symlink() and os.readlink(lock).endswith("-" + str(pid))


def stop_custom(clean):
    pid = custom_pid()
    if pid:
        require(owns_profile(pid), "Custom process does not own the expected profile")
        if clean:
            state(PROFILE, idle=True)
        require(pid == custom_pid(), "Custom process changed")
        os.kill(pid, signal.SIGTERM)
    wait_for(stopped, 50, "Custom did not stop. No forced quit was attempted.")
    if clean:
        require(marker()["state"] == "clean", "No clean shutdown marker")


def launch():
    run("/usr/bin/open", "-g", APP)


class StartupPending(RuntimeError):
    pass


def healthy(before, previous_start, workspace_files):
    def ready():
        pid = custom_pid()
        if not pid or not owns_profile(pid):
            return False
        record = marker()
        if record["state"] != "running" or record["startedAt"] <= previous_start:
            return False
        if not any(parent == pid and "(Renderer)" in path for parent, path in process_list().values()):
            return False
        try:
            opened = output("/usr/sbin/lsof", "-nP", "-a", "-p", str(pid), "-Fn").splitlines()
        except subprocess.CalledProcessError:
            return False
        return "n" + str(PROFILE / "openbot.db") in opened and "n" + str(APP / ASAR) in opened

    print("Waiting for Custom. Check the Mac for a Keychain prompt.", flush=True)
    try:
        wait_for(ready, 90, "Custom did not open the expected app and database")
    except RuntimeError as exc:
        if custom_pid():
            raise StartupPending("Custom is still open. Check macOS prompts, then run verify.") from exc
        raise
    check_retained(before, state(PROFILE))
    require(all(os.path.lexists(WORKSPACE / key) for key in workspace_files), "Workspace entries missing")
    require(ready(), "Custom exited during verification")


def install(app, candidate, profile, workspace, backup, start, check, stop):
    try:
        swap(app, candidate)
    except OSError:
        start()
        raise
    try:
        (backup / "status").write_text("new app installed\n")
        start()
        check()
    except StartupPending:
        (backup / "status").write_text("pending, candidate is the previous app\n")
        raise
    except BaseException:
        print("Startup failed. Preserving the failed state and restoring the backup.", flush=True)
        stop()
        for live, label in ((profile, "profile"), (workspace, "workspace")):
            restored = backup / ("failed-" + label)
            copy_verified(backup / label, restored)
            swap(live, restored)
        swap(app, candidate)
        (backup / "status").write_text("rolled back, candidate is the failed app\n")
        start()
        raise
    (backup / "status").write_text("verified, candidate is the previous app\n")


def verify_installed():
    current = verify_app(APP)
    for backup in sorted(BACKUPS.iterdir(), reverse=True):
        manifest = backup / "manifest.json"
        status = backup / "status"
        if not manifest.is_file() or not status.is_file():
            continue
        if not status.read_text().startswith(("verified,", "pending,")):
            continue
        versions = json.loads(manifest.read_text())
        if versions["newAsar"] != current:
            continue
        require(verify_app(backup / BUNDLE) == versions["oldAsar"], "Previous app does not match")
        baseline = state(backup / "profile", idle=True, offline=True)
        last_start = json.loads((backup / "profile" / MARKER).read_text())["startedAt"]
        healthy(baseline, last_start, files(backup / "workspace"))
        pending = status.read_text().startswith("pending,")
        if pending:
            status.write_text("verified, candidate is the previous app\n")
        print("Verified installed app and prior snapshot", backup)
        return pending
    raise RuntimeError("No update snapshot matches this installation")


def update():
    require(os.getuid() != 0 and sys.platform == "darwin", "Run as the signed-in Mac user")
    require(os.access(APP.parent, os.W_OK), "Applications is not writable")
    for item in (APP, PROFILE, WORKSPACE, BACKUPS, BUILD):
        require(item.resolve() == item and item.is_dir(), "Unexpected path: " + str(item))
        require(item.stat().st_uid == os.getuid(), "Unexpected owner: " + str(item))
        require(item.stat().st_dev == BACKUPS.stat().st_dev, "Atomic exchange needs one volume")
    pending = any(p.read_text().startswith("pending,") for p in BACKUPS.glob("*/status"))
    require(not pending, "Resolve the previous startup check with verify first")
    old = verify_app(APP)
    new = verify_app(BUILD)
    require(old != new, "The installed app already has this code")
    before = state(PROFILE, idle=True, offline=stopped())
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = Path(tempfile.mkdtemp(prefix=stamp + "-", dir=BACKUPS))
    print("Private backup:", backup, flush=True)
    candidate = backup / BUNDLE
    run("/usr/bin/ditto", BUILD, candidate)
    require(verify_app(candidate) == new, "Staged bundle failed verification")
    (backup / "manifest.json").write_text(json.dumps({"oldAsar": old, "newAsar": new, "utc": stamp}))
    (backup / "status").write_text("preparing, candidate is the new app\n")
    was_running = custom_pid() is not None
    try:
        stop_custom(clean=True)
        last_start = marker()["startedAt"]
        for source, label in ((PROFILE, "profile"), (WORKSPACE, "workspace")):
            copy_verified(source, backup / label)
        baseline = state(backup / "profile", idle=True, offline=True)
        check_retained(before, baseline)
        workspace_files = files(backup / "workspace")
        require(stopped() and verify_app(APP) == old, "Installation changed during backup")
        (backup / "status").write_text("data verified, ready to swap\n")
    except BaseException:
        if was_running and stopped():
            launch()
        raise

    def check():
        require(verify_app(APP) == new and verify_app(candidate) == old, "Unexpected app after swap")
        healthy(baseline, last_start, workspace_files)

    install(APP, candidate, PROFILE, WORKSPACE, backup, launch, check, lambda: stop_custom(clean=False))
    print("Custom updated. Previous signed app, profile and workspace retained.", flush=True)


def rehearse():
    with tempfile.TemporaryDirectory(prefix="custom-update-") as temp:
        root = Path(temp).resolve()
        app, candidate, profile, workspace, backup = [root / name for name in
                                                       ("app", "candidate", "data", "work", "backup")]
        for path in (app, candidate, profile, workspace, backup):
            path.mkdir()
        (app / "build").write_text("old")
        (candidate / "build").write_text("new")
        (workspace / "note").write_text("original")
        (workspace / "link").symlink_to("note")
        (profile / TEAM).write_text(json.dumps({"hosts": [{"serverId": "demo", "publicKey": "sample"}]}))
        with closing(sqlite3.connect(profile / "openbot.db")) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE projection_agents(agent_id, thread_id);
                CREATE TABLE projection_threads(thread_id, active_turn_id);
                CREATE TABLE projection_thread_messages(thread_id, message_id);
                CREATE TABLE projection_agent_memories(agent_id, memory_id);
                INSERT INTO projection_agents VALUES(1, 10);
                INSERT INTO projection_threads VALUES(10, NULL), (11, NULL);
                INSERT INTO projection_thread_messages VALUES(10, 20), (11, 21);
                INSERT INTO projection_agent_memories VALUES(1, 30);
            """)
        before = state(profile, idle=True, offline=True)
        copy_verified(profile, backup / "profile")
        copy_verified(workspace, backup / "workspace")
        launches = []

        def start():
            launches.append((app / "build").read_text())

        def simulate_failure():
            (workspace / "note").write_text("changed")
            with closing(sqlite3.connect(profile / "openbot.db")) as db:
                db.execute("DELETE FROM projection_thread_messages WHERE thread_id = 11")
                db.commit()
            check_retained(before, state(profile, offline=True))

        try:
            install(app, candidate, profile, workspace, backup, start, simulate_failure, lambda: None)
        except RuntimeError as exc:
            require(str(exc) == "Missing thread_messages after launch", "Unexpected failure")
        require(launches == ["new", "old"] and (workspace / "link").read_text() == "original"
                and (backup / "failed-workspace/note").read_text() == "changed", "Rollback failed")
        check_retained(before, state(profile, offline=True))
        install(app, candidate, profile, workspace, backup, start,
                lambda: check_retained(before, state(profile, offline=True)), lambda: None)
        require(launches[-1] == "new" and (candidate / "build").read_text() == "old", "Swap failed")
        def prompt():
            raise StartupPending("Sample prompt")

        try:
            install(app, candidate, profile, workspace, backup, start, prompt, lambda: None)
        except StartupPending:
            pass
        require(launches == ["new", "old", "new", "old"]
                and (backup / "status").read_text().startswith("pending,"), "Unexpected restart on prompt")
        print("Rehearsal passed for failure, success and pending startup")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("build", "rehearse", "update", "install-built", "verify"))
    args = parser.parse_args()
    if args.action == "rehearse":
        rehearse()
        return
    lock_dir = ROOT / ".openbot-build"
    lock_dir.mkdir(exist_ok=True)
    with (lock_dir / "custom-update.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.action in ("build", "update"):
            build()
        if args.action in ("install-built", "update", "verify"):
            require(BACKUPS.resolve() == BACKUPS, "Unexpected backup path")
            BACKUPS.mkdir(mode=0o700, exist_ok=True)
            require(BACKUPS.stat().st_uid == os.getuid() and not BACKUPS.stat().st_mode & 0o077,
                    "Backups must be private to the current user")
            with (BACKUPS / ".lock").open("a") as user_lock:
                fcntl.flock(user_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                if args.action == "verify":
                    refresh = verify_installed()
                else:
                    update()
                    refresh = True
            if refresh:
                try:
                    run(sys.executable, "-B", ROOT / "scripts/import-custom-usage.py", "import")
                except (OSError, subprocess.CalledProcessError) as exc:
                    raise RuntimeError("App verified. Usage refresh failed. Retry import-custom-usage.py import.") from exc


if __name__ == "__main__":
    main()
