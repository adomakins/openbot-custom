"""Import a consistent snapshot of the official Mac server's usage into Custom."""

import argparse
import fcntl
import json
import os
import sqlite3
import subprocess
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUPPORT = Path.home() / "Library/Application Support"
SOURCE = SUPPORT / "OpenBot/openbot.db"
CUSTOM = SUPPORT / "OpenBot Custom/openbot.db"
BACKUPS = SUPPORT / "OpenBot Custom Backups"
MAINTENANCE = "OpenBot Custom (maintenance)"
COLUMNS = {
    "agent_usage_records": "agent_id record_id session_id turn_id provider model occurred_at tokens_json estimated_cost_usd rate_basis recorded_at",
    "agent_usage_activity": "agent_id activity_id session_id turn_id provider model kind occurred_at",
    "agent_usage_skill_loads": "agent_id load_id session_id turn_id provider model skill tokens estimated_cost_usd occurred_at",
}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def connect(path, mode="ro"):
    db = sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True, isolation_level=None, timeout=3)
    db.execute("PRAGMA foreign_keys=ON")
    if mode == "ro":
        db.execute("PRAGMA query_only=ON")
    return closing(db)


def check_database(db):
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Database check failed")
    require(not db.execute("PRAGMA foreign_key_check").fetchone(), "Foreign key check failed")


def read(db):
    snapshot = {}
    for table, fields in COLUMNS.items():
        info = db.execute(f"PRAGMA table_info({table})").fetchall()
        require([r[1] for r in info] == fields.split() and [r[5] for r in info] == [1, 2] + [0] * (len(info) - 2),
                "Unexpected usage schema in " + table)
        require(db.execute("SELECT type FROM sqlite_schema WHERE name=?", (table,)).fetchone() == ("table",),
                "Usage table missing")
        snapshot[table] = {row[:2]: row for row in db.execute(f"SELECT * FROM {table}")}
    return snapshot


def counts(rows):
    return {table: len(data) for table, data in rows.items()}


def snapshot(path):
    with connect(path) as db:
        db.execute("BEGIN")
        return read(db)


def unique_fields(items):
    result = dict(items)
    require(len(result) == len(items), "Duplicate usage mapping key")
    return result


def load_mapping(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077, "Expected a private usage mapping file")
    config = json.loads(path.read_bytes(), object_pairs_hook=unique_fields)
    require(isinstance(config, dict) and set(config) == {"agents", "maintenance"}
            and isinstance(config["agents"], dict), "Invalid usage map")
    pairs = config["agents"].copy()
    owner = config["maintenance"]
    ids = [owner, *pairs, *pairs.values()]
    require(all(isinstance(key, str) and key.startswith("agent-") and len(key) <= 256 for key in ids)
            and len(set(ids)) == len(ids), "Usage mapping must pair distinct agent IDs one to one")
    pairs[owner] = MAINTENANCE
    return pairs


def roster(db):
    return {row[0] for row in db.execute("SELECT agent_id FROM projection_agents")}


def validate_targets(db, pairs):
    live = roster(db)
    require(not live.intersection(pairs) and MAINTENANCE not in live, "Custom identity collision")
    require(set(pairs.values()) - {MAINTENANCE} <= live, "A mapped Custom agent is missing")


def attribute(source, current, pairs, bound):
    incoming = {}
    adjusted = {}
    moves = {}
    for table, rows in source.items():
        incoming[table] = {}
        adjusted[table] = current[table].copy()
        moves[table] = []
        for key, row in rows.items():
            owner, item = key
            require(owner in pairs, "Unmapped official usage. Review usage-map.json.")
            target = pairs[owner]
            mapped = (target, item)
            incoming[table][mapped] = (target, *row[1:])
            if key in current[table]:
                require(mapped not in current[table], "Both copies of a usage row exist")
                previous = adjusted[table].pop(key)
                adjusted[table][mapped] = (target, *previous[1:])
                moves[table].append((target, owner, item))
            elif mapped in current[table]:
                require(bound, "Usage collision before the first mapped import")
        require(not any(key[0] in pairs for key in adjusted[table]), "Unverified old usage remains")
    return incoming, adjusted, moves


def combine(source, current):
    merged = {}
    for table, rows in source.items():
        existing = current[table]
        for key in rows.keys() & existing.keys():
            if rows[key] != existing[key]:
                require(table == "agent_usage_activity" and rows[key][6] == "turn"
                        and rows[key][:5] == existing[key][:5] and rows[key][6:] == existing[key][6:],
                        "Conflicting historical row in " + table)
        merged[table] = {**existing, **rows}
    return merged


def apply_rows(db, source, current, merged, moves):
    require(db.in_transaction, "Import needs a transaction")
    for table, fields in COLUMNS.items():
        require(not db.execute("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND tbl_name=?", (table,)).fetchone(),
                "Unexpected usage trigger")
        item = fields.split()[1]
        db.executemany(f"UPDATE {table} SET agent_id=? WHERE agent_id=? AND {item}=?", moves[table])
        new = source[table].keys() - current[table].keys()
        placeholders = ",".join("?" for _ in fields.split())
        db.executemany(f"INSERT INTO {table} ({fields.replace(' ', ',')}) VALUES ({placeholders})",
                       (source[table][key] for key in new))
    table = "agent_usage_activity"
    db.executemany("UPDATE agent_usage_activity SET model=? WHERE agent_id=? AND activity_id=?",
                   ((row[5], *key) for key, row in source[table].items()
                    if key in current[table] and current[table][key] != row))
    require(read(db) == merged, "Post-import comparison failed")
    check_database(db)


def backup(path, destination):
    require(not destination.exists(), "Backup already exists")
    with connect(path) as src, closing(sqlite3.connect(destination)) as copy:
        src.backup(copy)
        check_database(copy)


def write(db, source, current, pairs, bound, merged, commit):
    db.execute("BEGIN IMMEDIATE")
    try:
        require(not db.execute("SELECT 1 FROM projection_threads WHERE active_turn_id IS NOT NULL LIMIT 1").fetchone(),
                "Custom has an active turn. Retry when idle.")
        require(read(db) == current, "Custom usage changed. Run again.")
        validate_targets(db, pairs)
        incoming, adjusted, moves = attribute(source, current, pairs, bound)
        apply_rows(db, incoming, adjusted, merged, moves)
        db.execute("COMMIT" if commit else "ROLLBACK")
    except BaseException:
        if db.in_transaction:
            db.rollback()
        raise


def report(path):
    code = """
import { DatabaseSync } from "node:sqlite";
import { readUsageReport } from "./src/backend/database/usage-report.ts";
import { analyticsRange, decodeHostAnalytics } from "@openbot/contracts/ipc";
const db = new DatabaseSync(process.argv[1], { readOnly: true });
const {startDate, endDate, timeZone} = analyticsRange("", 30);
const result = decodeHostAnalytics(readUsageReport(db, {startDate, endDate, timeZone}));
console.log(JSON.stringify({tokens:result.totals.processedTokens, turns:result.totals.turns,
  agents:result.agents.length, days:result.daily.filter(d=>d.processedTokens).length,
  models:result.models.length, skills:result.skills?.length, cost:result.totals.estimatedCostUsd?.toFixed(8)}));
db.close();
"""
    raw = subprocess.check_output([ROOT / ".local/toolchain/bin/node", "--import", "tsx", "--input-type=module",
                                   "-e", code, path], cwd=ROOT, text=True)
    return json.loads(raw)


def rehearse(path, source, current, pairs, bound, merged):
    with connect(path, "rw") as db:
        write(db, source, current, pairs, bound, merged, False)
        require(read(db) == current, "Rollback failed")
        write(db, source, current, pairs, bound, merged, True)
        changes = db.total_changes
        write(db, source, merged, pairs, True, merged, True)
        require(db.total_changes == changes, "Repeated import wrote data")
    return report(path)


def run(mode):
    for path in (SOURCE, CUSTOM):
        require(path.is_file() and path.resolve() == path and path.stat().st_uid == os.getuid(), "Unexpected profile")
    require(not SOURCE.samefile(CUSTOM), "Database paths overlap")
    require(BACKUPS.is_dir() and BACKUPS.resolve() == BACKUPS and BACKUPS.stat().st_uid == os.getuid()
            and BACKUPS.stat().st_mode & 0o077 == 0, "Expected private Custom backup directory")
    with (BACKUPS / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        config = BACKUPS / "usage-map.json"
        bindings = BACKUPS / "usage-bindings.json"
        pairs = load_mapping(config)
        bound = os.path.lexists(bindings)
        if bound:
            require(load_mapping(bindings) == pairs, "Usage map changed. Review previous assignments first.")
        with connect(SOURCE) as db:
            db.execute("BEGIN")
            source = read(db)
            require(bound or pairs.keys() <= roster(db), "Unknown official agent in map")
        with connect(CUSTOM) as db:
            db.execute("BEGIN")
            validate_targets(db, pairs)
            current = read(db)
        incoming, adjusted, moves = attribute(source, current, pairs, bound)
        merged = combine(incoming, adjusted)
        print("Reassigned usage rows", counts(moves))
        print("Source snapshot", counts(source), "Custom before", counts(current), "Expected", counts(merged))
        if current == merged:
            print("Already current", report(CUSTOM))
            return
        with tempfile.TemporaryDirectory(prefix="usage-check-", dir=BACKUPS) as folder:
            trial = Path(folder) / "test.db"
            backup(CUSTOM, trial)
            expected = rehearse(trial, source, current, pairs, bound, merged)
            print("Rollback, import, second pass and usage report passed", expected)
        artifact = ROOT / ".openbot-build/usage-import-check.json"
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_text(json.dumps({"rollback": True, "secondPassWrites": 0, "reportDecoded": True}))
        if mode == "preview":
            return
        folder = Path(tempfile.mkdtemp(prefix="usage-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-"),
                                       dir=BACKUPS))
        copy = folder / "before.db"
        backup(CUSTOM, copy)
        require(snapshot(copy) == current, "Custom changed during backup. Retry.")
        print("Verified private database backup", folder, flush=True)
        require(load_mapping(config) == pairs, "Usage map changed during rehearsal")
        if not bound:
            with bindings.open("x") as stream:
                json.dump({"agents": {k: v for k, v in pairs.items() if v != MAINTENANCE},
                           "maintenance": next(k for k, v in pairs.items() if v == MAINTENANCE)}, stream)
        require(load_mapping(bindings) == pairs, "Usage assignments changed during rehearsal")
        with connect(CUSTOM, "rw") as db:
            write(db, source, current, pairs, bound, merged, True)
        print("Committed", counts(merged), flush=True)
        actual = snapshot(CUSTOM)
        require(all(all(actual[t].get(k) == v for k, v in rows.items()) for t, rows in merged.items()),
                "Database changed after commit. Inspect before retrying.")
        require(report(CUSTOM) == expected, "Report changed after commit. Inspect concurrent activity.")
        print("Live report matches the rehearsal")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("preview", "import"))
    os.umask(0o077)
    run(parser.parse_args().action)
