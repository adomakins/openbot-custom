# 03. Update and recover the Mac app

[The local updater](../../scripts/update-custom-mac.py) builds the reviewed checkout, signs the app, makes a private backup and replaces only `/Applications/OpenBot Custom.app`. It runs on demand from outside Custom. It never fetches or publishes source, schedules jobs, migrates the official profile or installs a DMG.

## Run an update

Use the repository root on the Apple silicon Mac with Xcode, the project dependencies and the [local launcher](../openbot-custom.md#phase-4-development-environment) ready. Keep a separate backup of important data. Wait until Custom is idle. Keep the Mac available for password prompts.

```sh
/usr/bin/python3 -B scripts/update-custom-mac.py update
```

| Action | Effect |
| --- | --- |
| `rehearse` | Exercise success, rollback and pending startup with disposable folders and SQLite data. |
| `build` | Check renderer types, prepare runtimes, build a signed app in `dist/custom-update/mac-arm64/` and verify it. |
| `install-built` | Install the already verified local build after checking it again. |
| `update` | Run build and installation in sequence. |
| `verify` | Compare the running installation with its matching backup without restarting. Mark a pending check verified on success. |

The first live run used the build and installation steps separately. The local `.local/dev` launcher is excluded from Git. To adapt the process, use the pinned Node and Bun versions, an isolated build home, UTC and the [Custom builder configuration](../../electron-builder.custom.cjs). Use the normal Mac user, with write access to Applications. All directories participating in an exchange must share one volume.

## How it works

1. Verify signatures, bundle identity and embedded package metadata. Reject an identical code archive, unexpected paths, an upstream update feed, multiple Custom instances or an updater running inside Custom.
2. Stage the verified app in a private timestamped folder under `~/Library/Application Support/OpenBot Custom Backups/`. Check for active turns. Send the normal termination signal to the exact Custom process that owns the profile. Wait for a clean exit. Never force a quit.
3. Copy the Custom profile and workspace with symbolic links preserved. Skip transient sockets. Compare file hashes and link targets. Check the closed database without writing to it. A nonempty transaction log blocks this check.
4. Exchange the staged and installed app directories with the atomic macOS `RENAME_SWAP` operation. The previous signed app now occupies the backup slot. Check both apps and launch the installed one.
5. Check the new startup marker, process, renderer, open database and app archive. Check database integrity, server ID and public key, prior agent and thread IDs, message and memory IDs and workspace paths. Checks compare identifiers without logging chat contents.

This simplified example shows the order inside `install()`. The full function handles errors.

```python
swap(app, candidate)
start()
check()
```

After startup passes, the updater runs the [mapped usage import](04-usage-import.md) outside the backup lock. If startup is pending, the first successful verification runs it. A refresh failure leaves the installed app running.

## Recovery and limits

- Read the snapshot's `status` and `manifest.json` first. A pre-install folder can contain the **new** app. A verified folder holds the **previous** app and matching `profile` and `workspace` copies. Keep these private. They include local account data. They do not back up macOS Keychain, external folders or system permissions. No automatic cleanup runs.
- A failed check after the exchange triggers a normal stop and recovery attempt. The updater copies the saved data, exchanges it with the failed state, swaps the app back and requests a launch. Failed data remains under `failed-profile` and `failed-workspace`. If a safe stop or swap fails, preserve all copies and inspect the state before retrying. Each swap is atomic. A power loss can still interrupt the overall sequence.
- A slow startup can mean macOS is awaiting [Keychain approval](https://support.apple.com/en-euro/guide/keychain-access/kyca1243/mac). After 90 seconds with Custom still running, the updater leaves the app open and marks the check pending. Resolve the prompt locally and run `verify`. The updater never enters a password or changes Keychain permissions.
- On 2026-12-21, `verify` confirmed startup after local Keychain approval. Until Custom opens its database, scheduled work can be delayed. At startup, schedules with `skip` omit missed runs. Those with `run-once` can start immediately. Check the run history before considering a replay. If the usage importer stops because a turn is active, wait for idle and run `/usr/bin/python3 -B scripts/import-custom-usage.py import` from the repository root. A second `verify` on an already verified installation does not refresh usage.
- The initial run on 2026-12-20 stopped before replacement when SQLite could not open the closed copy. The revised check uses immutable mode only on a closed database with no outstanding transaction log. The second run passed. The operator confirmed the updated interface. Recovery and pending startup were rehearsed with disposable data. The operator confirmed that the iPhone still connected after replacement.

## Reconcile with upstream

Review the names and columns in [the database code](../../src/backend/openbot-database.ts), [team file](../../src/main/team-store.ts), [run marker](../../src/main/run-marker.ts), [termination handler](../../src/main/index.ts) and [packaging rules](../../electron-builder.yml). Confirm the snapshot covers new data locations. Rehearse a failure before trusting a new schema. Test an update with a fresh sample profile before using important data.
