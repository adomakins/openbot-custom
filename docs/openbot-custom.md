# OpenBot Custom roadmap

**The first Custom update passed on 20 December 2026.** Both Mac apps ran side by side.
The operator confirmed iPhone messaging over cellular before the update and the hidden credits
shortcut after the update. The iPhone still connected after replacement. Subsequent local builds still use ad hoc signing and can trigger Keychain prompts.

See the [change catalog](custom-changes/README.md) for implementation details and checks after upstream merges.

## Implementation roadmap

| Phase | Work | Status |
| --- | --- | --- |
| 1 | Create the GitHub fork | Complete |
| 2 | Clone the source and configure the upstream remote | Complete |
| 3 | Create a dedicated maintenance agent | Complete |
| 4 | Set up the development environment | Complete |
| 5 | Build, sign and install an isolated OpenBot Custom Mac app | Complete |
| 6 | Verify account access and iPhone connectivity | Complete |
| 7 | Automate updates and backups | Backup and restart verified, including delayed startup |
| 8 | Migrate existing agents and conversations | Switched to Custom. Owner reviews access |
| 9 | Implement custom features | Installed. Startup verified on 21 December. Live feature checks remain |

## Checks for the first Mac installation

### Phase 4. Development environment

- [x] Verify Node.js 24 and stable Bun 1.4.2 against the [source requirements](../README.md).
- [x] Install dependencies with the frozen lockfile and verify the Electron files.
- [x] Prepare a separate test profile and local databases. Check the development
      environment and preview startup without launching the app.
- [x] Check the Mac compiler and signing tools. A small test program passed local
      ad hoc signing and verification. Developer ID signing remains open for distribution.

**Local setup verified on 20 December 2026.** In this checkout, use `.local/dev dev:verify`
to check readiness and `.local/dev dev --dry-run` to preview startup. The local launcher
uses a separate home directory and runs catalog preparation in UTC to avoid a ZIP date
error. It is excluded from Git. The host Codex sign-in passed. The test profile has
no Codex sign-in. No credentials were copied.

### Phase 5. Isolated Mac app

- [x] Verify the Xcode license and initial setup.
- [x] Build OpenBot Custom for Apple silicon with its own app identity and profile.
- [x] Verify the local ad hoc signature inside the mounted disk image, the Applications
      link and the disk image checksum. Compare the copy in Downloads with the original.
- [ ] For distribution, obtain a Developer ID Application certificate and notarize the app.
      This local test build has neither.
- [x] Install and reopen the app. Keep the official app available for comparison.
      Verify that each app uses its own data.

The local build uses `app.openbot.custom.desktop`, `~/Library/Application Support/OpenBot Custom`
and `~/OpenBot Custom`. It does not register the official invitation scheme or use the official
updater. The local signing configuration allows libraries without a matching Apple team
signature. Use this configuration for local tests only.

To reproduce the local build with the Phase 4 tools, run from the checkout root.

```sh
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
export TZ=UTC CSC_IDENTITY_AUTO_DISCOVERY=false
.local/dev voice:prepare-runtime &&
.local/dev prepare:remote-desktop-runtime &&
.local/dev verify:remote-desktop-runtime &&
.local/dev prepare:cua-driver &&
.local/dev build &&
.local/dev electron-builder --mac dmg --arm64 --publish never --config electron-builder.custom.cjs
```

The output goes to `dist/custom/`. The standard `dist:mac` command still uses the upstream identity.

### Phase 6. Account and iPhone

- [x] Verify hosted account sign-in and connect the iPhone app to the Custom Mac instance.
- [x] Send a test message from the iPhone. Verify it appears on the Mac and the reply reaches the iPhone.
- [x] Confirm iPhone access after replacement. The operator reported that the phone still connects.

## Phases 7 and 8. Updates and migration

See [the update procedure](custom-changes/03-mac-updater.md). The updater runs on demand.
The first successful replacement preserved the Custom server identity and sample conversation.
The operator reported repeated Keychain prompts. Screen recording, system audio and control
permissions appeared enabled after launch. Their operation was not independently tested.

- [x] Automate backup before each update and check that the updated app starts.
- [x] Test an update with sample agents and conversations. Verify that all remain available.
- [x] Simulate a failed update with disposable files and a sample database. Verify that the rollback script
      restores the previous app and its compatible data from backup.
- [ ] Evaluate a consistent signing identity for future builds.
- [x] Obtain approval to copy the idle agents and their saved conversations.

### Migration checklist

- [x] Let active turns finish and resolve queued work on the source. Idle threads can stay open.
      The transfer copies saved history. It cannot resume a live run or its provider session.
- [x] Check the app preferences separately. The [transfer format](architecture/agents.md#instance-transfer)
      excludes them. The restart retained appearance, logo, interface size and notifications.
      The menu bar preference stays separate.
- [x] Compare Proactivity preferences, topics, alert hours and sources. Enable Custom
      and exclude Official. Prior follow-up items stay on Official.
- [x] Import a [usage snapshot](custom-changes/04-usage-import.md) and verify both days in the Custom report. The [usage report](../src/backend/database/usage-report.ts)
      reads server-local records. The [transfer manifest](../src/main/instance-transfer-manifest.ts)
      has no usage ledger. Keep the source reports accessible and verify totals before retiring a server.
- [x] Repeat the import after source runs finish. Map original agent IDs to new IDs only after verifying each match.
- [x] Keep the maintenance agent on the official server so it can recover Custom independently.
      Exclude it from the agent transfer to prevent duplicate work.
- [x] Back up both sides and verify the [agent copies](custom-changes/05-agent-transfer.md).
      The copies stayed paused during the test. Official kept the schedules until the switch.
- [x] Check names and totals in the whole-server usage report. The updater refreshes usage after a verified installation.
- [x] Match the later messages, memory settings, archived channels, shared documents and shared records.
- [x] Confirm a reply in a transferred side thread and check that Composio is enabled after sign-in.
- [x] Switch all schedules once. Verify the next run times and archive the originals on Official.
- [ ] Owner to review folder access and Computer Use on Custom. Check the first scheduled
      results for missing access. No extra runs were started during the switch.

On 20 December 2026 the original transfer test expected two chats and found three.
A separate local test included the routine thread, compared all three chat histories
between sample profiles and passed 94 checks. The original test remains unchanged.
That test used disposable data. The subsequent live copy is documented above.

## Phase 9 feature list

| ID | Feature | Status |
| --- | --- | --- |
| 01 | [Open the main chat from the sidebar](#01-sidebar-navigation) | [Combined preview passed](custom-changes/09-sidebar-navigation.md) |
| 02 | [Report provider usage accurately](#02-provider-usage) | [Simulated reports checked. Live totals can be incomplete](custom-changes/07-provider-usage.md) |
| 03 | [Choose provider, model and effort per thread](#03-thread-settings) | [Combined preview and simulated turns passed](custom-changes/06-thread-harness.md) |
| 04 | [Use a signed-in Chrome tab from desktop chat](#04-chrome-tab-access) | [Owner opt-in with the stock extension](custom-changes/10-chrome-tab.md) |
| 05 | [Show workers in the sidebar](#05-worker-visibility) | [Combined preview passed](custom-changes/08-active-threads.md) |
| 06 | [Hide the desktop credits shortcut](custom-changes/02-credits-shortcut.md) | Installed and confirmed |

Statuses refer to OpenBot Custom. Upstream and prototype notes below come from the
20 December 2026 project notes. They have not been independently verified.

### 01. Sidebar navigation

Select the current agent once to return from any side thread to the main chat.

| Thread list | Click target | Expected result |
| --- | --- | --- |
| Any | Current agent | Open the main chat and keep the thread tab. |
| Automatic preview or manual list | Another agent | Open that agent's main chat. |
| Collapsed | Another agent | Resume its conversation with the existing priority for threads that need attention. |
| Automatic preview or manual list | Thread row | Open the selected thread. |
| Any | Chevron | Toggle the thread list without switching chats. |

**Acceptance check.** Select a working thread while **All threads** is visible.
Click the agent name once and verify that the main chat opens. Repeat after manual expansion
and after collapse. With the list collapsed, leave a thread active, switch agents and return.
Verify that the thread resumes.

### 02. Provider usage

- **Codex**. Track each child agent separately. Attribute its usage to the owner
  at the child model's price. Replaying an event must not increase the total.
- **Claude**. Reconcile cumulative totals with the final input, cache and output
  counts. Count each token once.
- **Gemini**. Verify the reported upstream fix in the Custom build.

The combined tests cover replay, late reports and retries for Codex, Claude Code and Antigravity. Missing provider data can still cause gaps. Cost estimates use API prices.

Related work includes [issue #35473](https://github.com/openbot-hub/openbot/issues/35473),
[issue #35475](https://github.com/openbot-hub/openbot/issues/35475) and
[PR #33917](https://github.com/openbot-hub/openbot/pull/33917).

### 03. Thread settings

Allow optional provider, model and reasoning effort settings for threads created
by a user or a parent agent. Keep defaults for omitted settings. Preserve the
parent's identity, permissions and workspace. The provider continues to manage
its native subagents.

Keep the existing [iPhone request](../apps/mobile/src/features/servers/screens/agent-task-screen.tsx)
compatible with the [thread protocol](../packages/contracts/src/team-protocol/agent-tasks-v1.ts).
A new phone thread with no override inherits the agent defaults. The Mac should look up
a saved override for a follow-up by server, agent and thread. A request in chat to start
a thread with a named model should use an optional model selection on the agent's start
tool. Validate availability and report any fallback. This is separate from a provider's
native subagents. Preserve permission checks.
A future native picker needs client support and a negotiated protocol extension.

Test simultaneous threads with different settings, follow-up messages and restart.
If a fallback occurs, show which provider and model actually ran the task.

Review the [thread proposal](https://github.com/openbot-hub/openbot/issues/20060#issuecomment-7893280989)
and coordinate with [PR #29088](https://github.com/openbot-hub/openbot/pull/29088).

### 04. Chrome tab access

The owner can enable [shared Chrome tabs](custom-changes/10-chrome-tab.md) per private agent for local main chat and user-opened threads. The stock extension shares up to 50 eligible tabs. Keep site prompts, sensitive-action confirmations and Take over. Recheck the member, conversation and extension session on each turn.

The optional Custom extension flow still requires approval for one request and one tab. Keep its tab details out of other threads. End each grant on revocation or task completion.

The notes list both the [Chrome proposal](https://github.com/openbot-hub/openbot/issues/17386#issuecomment-7893281263)
and the thread proposal as awaiting upstream approval.

### 05. Worker visibility

The sidebar shows active threads and known running worker counts. In Settings, go to General > Conversations to turn automatic previews on or off.

See [PR #12000](https://github.com/openbot-hub/openbot/pull/12000) and
[issue #3447](https://github.com/openbot-hub/openbot/issues/3447).

## Updating this tracker

Use **Pending** for a phase that has not started and **Planned** for a feature queued
for later. Use **In progress** when work starts or **Blocked** when it cannot continue.
Record the blocker and the next step. Mark work **Complete** after verification and
link the relevant test, commit or change note when available.
