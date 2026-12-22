# 04. Import Mac usage history

The [importer](../../scripts/import-custom-usage.py) adds an official OpenBot server's saved usage to the Custom server on the same Mac. It keeps both servers and their agents separate. Use it only for profiles owned by the same person, with compatible access to reports. The Custom server's usage viewers will see combined totals.

## Run from the repository root

Use the Mac user who owns both profiles. Both apps can stay open. Wait for Custom to be idle. The script requires the [local toolchain](../openbot-custom.md#phase-4-development-environment), installed dependencies and the private backup directory created by the [Custom updater](03-mac-updater.md).

```sh
/usr/bin/python3 -B scripts/import-custom-usage.py preview
/usr/bin/python3 -B scripts/import-custom-usage.py import
```

Preview reads a snapshot of the official database and rehearses the merge in a temporary copy of Custom. Import repeats the checks with a fresh snapshot. If changes are needed, it saves and verifies a private SQLite backup under `~/Library/Application Support/OpenBot Custom Backups/usage-…/before.db`. Keep the backup private. It includes the Custom chat database.

The [Mac updater](../../scripts/update-custom-mac.py) runs the import after a successful replacement, including a pending startup that passes a later verification. A failure in usage refresh leaves the verified app in place. Retry the import separately after resolving the cause. A build without installation never refreshes usage.

In Custom, select **OpenBot Custom**, reopen **Usage** and use the whole-server view. This is a snapshot. Between updates, run the import manually for current numbers. Do not add these combined figures to the official figures a second time.

## Behavior

The source opens read-only. A read transaction covers three [report tables](../../src/backend/database/usage-report.ts). Each row keeps the original session, turn, model, provider and time. The destination agent ID comes from a verified one-to-one transfer map. The tables use the following secondary keys.

| Table | Key paired with agent ID | Data |
| --- | --- | --- |
| `agent_usage_records` | `record_id` | Token deltas, costs and rate basis |
| `agent_usage_activity` | `activity_id` | Turns and message counts |
| `agent_usage_skill_loads` | `load_id` | Skill load estimates |

## Agent identity

The private backup directory contains `usage-map.json` with owner-only access. For example, a transfer with a single agent has this shape.

```json
{
  "agents": {"agent-source-example": "agent-target-example"},
  "maintenance": "agent-maintainer-example"
}
```

Generate the pairs from the verified transfer results. Never infer them from a name alone. Keep the first import's matching `usage-bindings.json` and the map together. A missing roster entry, an unexpected ID, a change to an established pairing or conflicting records stops the import for review. Original agents can retire after a successful mapped import. Preserve their history with one final refresh before retirement.

The first mapped import moves previously imported rows to the destination agent IDs. It checks that the original rows still exist on the source. The [desktop report](../../src/renderer/src/features/usage/AgentUsagePanel.tsx) resolves the current agent name from the Custom roster. Usage from the maintenance agent stays separate under `OpenBot Custom (maintenance)`. This is a report label, with no corresponding Custom agent. It appears in the whole-server breakdown and may be absent from agent selectors.

The importer compares complete rows before inserting missing keys.

```python
new = source[table].keys() - current[table].keys()
```

An [existing turn can change model](../../src/backend/database/agent-usage.ts) after a reroute. The importer accepts that correction and stops on other row conflicts. Use the mapping for one official server only.

The importer leaves conversations, provider counters, payments, credits, limits and schema dates alone. The report's collection start label still reflects Custom's setup. The import does not change the upstream counting method or repair missing usage.

## Verification and recovery

On 2026-12-20 the rehearsal checked rollback and replay. Additional checks covered an active turn, a later snapshot, a changed model and a conflicting row. The live report matched the rehearsal. Existing Custom usage, agents, threads, messages, checkpoints and schema markers were unchanged. The report check uses the [same decoder](../../packages/contracts/src/ipc-host-analytics.ts) and 30-day range as the desktop report. Full row checks cover all dates.

A write uses one transaction. A failure before commit rolls back its changes. If the script reports a problem after commit, inspect the new report and backup first. Do not overwrite a live database. To undo a committed import, compare the backup and current rows in an isolated copy and preserve later activity. The database backup alone cannot restore a whole installation.

After an upstream update, check the table columns, keys, [usage writer](../../src/backend/database/agent-usage.ts), report queries, agent filters and [transfer format](../../src/main/instance-transfer-manifest.ts). If transfer gains usage support, reconcile the two sources before importing again.
