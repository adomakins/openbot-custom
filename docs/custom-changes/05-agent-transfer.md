# 05. Copy agents between Mac servers

Use a one-time copy for the move to Custom. Keep the maintenance agent on the official server so it can restore Custom even if Custom fails to start. The transfer does not keep later edits or conversations in sync.

## Scope and implementation

The [transfer service](../../src/main/instance-transfer-service.ts) exports agent definitions and files. The [history writer](../../src/main/instance-transfer-history.ts) packages chat messages and attachments. The [history importer](../../src/backend/agent-history-transfer.ts) gives the copies new IDs. The transfer does not move a running process or an active provider session. A follow-up starts work on the destination.

For this move a local adapter used the same service offline. It started the data stores without starting agents, providers or the scheduler. It read an isolated copy of the source database and selected workspaces. Only that copy went through the newer database migrations. These are the export options.

```ts
const selection = {
  agentIds,
  includeFiles: true,
  includeHistory: true,
  includeChannelMessages: false,
  includeSettings: false,
  includeServerPreferences: false,
}
```

The adapter checked the saved provider and model against the exported selection. It created each agent with workspace access only and disabled Computer Use. It set each imported routine to inactive at creation. This is the relevant part of the adapter.

```ts
createRoutine: (input, options) =>
  agents.createRoutine({ ...input, active: false }, options)
```

The private transfer files and local adapter are outside the published change set. The standard [server transfer](../architecture/agents.md#instance-transfer) may use different permission and routine defaults. Inspect these before a future transfer.

## Checks before and after the copy

1. Wait for turns and queued deliveries to finish. Exclude maintenance. Check the source again before and after the copy.
2. Back up the source database and selected workspaces. Rehearse on a copy of Custom. Reject duplicate names, missing agents and unexpected warnings. Check both rosters and new workspace paths.
3. Stop only idle Custom. Use the [Mac updater](../../scripts/update-custom-mac.py) backup and identity checks. Preserve the previous profile and workspace together. Apply the verified export once.
4. Compare saved profile fields, instructions, memories, schedules, thread titles, archive flags and message authors. Check exported file bytes and attachment contents. Check the main conversation and a side thread from each agent. Reopen Custom and verify its previous server identity and data.
5. Pair each selected source key with the new ID from this import. Reject reused IDs and verify the destination records. Store the mapping privately for the [usage import](04-usage-import.md). Do not infer the pairs from the current agent names on a later run.

The rehearsal compared message text, authors and timestamps, saved files, memories and schedules.

## Reconcile while Custom is idle

The second pass matched saved chats by agent and message history. Compare the author, time and text before appending later messages. Preserve destination thread IDs and match memory inclusion settings.

The [history reader](../../src/backend/agent/handoff-history.ts) prepared recent context for each chat without starting a model. The [first reply](../../src/backend/agent/thread-lifecycle.ts) starts a new provider session. A safe test is to ask the agent for a summary without changes. After activity on both sides, review the two histories before any later reconciliation. A simple append is safe only for an unchanged prefix.

```ts
const signature = (m: ConversationMessage) => JSON.stringify([m.author, m.createdAt, m.text])
const prefixMatches = target.length <= source.length &&
  target.every((m, i) => signature(m) === signature(source[i]))
```

Check attachment bytes and message references separately. Stop on conflicts. Use the [history import event](../../src/backend/agent-history-transfer.ts) and map new message, routine and memory references.

The [lock in the sidebar](../../packages/ui/src/features/agents/agent-access.ts) indicates workspace-only access. It does not prevent replies. During the test, Custom was excluded from [proactive follow-ups](../../src/backend/follow-ups/service.ts) during the test. Account preferences stay in place. Verify that no turns or queued deliveries are active and that all copied schedules remain paused. A manual reply can start work.

## Checks for a future switch

- Review external folders, Computer Use and provider sign-ins. The transfer does not grant access to those resources. Review any absolute paths in instructions and files. Check one normal task before enabling a schedule.
- Keep the originals scheduled until each replacement is ready. Pause an original before enabling its copy. Check the next run time and destination. Reconcile new activity on the original server before retiring an agent.
- Account secrets, external folder grants and live sessions are outside this move. The transfer filters workspace files and omits message reactions and delivery state. Keep the original server for anything outside the export.
- To undo this copy, stop Custom while idle, save its current state and review changes since the transfer. Restore the matching pre-transfer profile and workspace together. Set aside the matching usage map and bindings before any new import. Do not replay a transfer into an already populated roster.

After an upstream change, compare the [manifest](../../src/main/instance-transfer-manifest.ts), the history format, workspace filters, routine activation and access defaults. Rehearse with disposable profiles first. If upstream adds a transfer map or paused imports, use the supported options and repeat the same checks.

## Switch to Custom on 20 December 2026

Reconnect app integrations and test a copied side thread before switching.

1. Match all schedules by the private agent map and routine name. Compare instructions, time zone, delivery location, missed-run policy, limit policy, schedule and next run time. Rehearse on a copy.
2. Pause each original in OpenBot. Confirm zero active schedules on both servers. Stop only idle Custom and verify a profile backup. Exclude Official from Proactivity before enabling Custom.
3. In one transaction on the stopped Custom profile, use the [routine store](../../src/backend/agent-routine-store.ts) to activate the matched copies. One instruction referenced the old workspace. Replace that path with the mapped Custom workspace. Leave project paths unchanged.

```ts
const instruction = r.instruction.replaceAll(source, agent.workspacePath)
const result = routines.update({
  agentId: agent.id,
  routineId: r.id,
  active: true,
  ...(instruction === r.instruction ? {} : { instruction }),
})
assert(result.active && Date.parse(result.trigger.nextRunAt) > Date.now())
```

4. Use the [follow-up store](../../src/backend/follow-ups/store.ts) for Custom. Check the [server participation rules](../../src/backend/follow-ups/service.ts) against both installed versions. Preserve account preferences.
5. Restart Custom. Verify its identity, saved data, next run times and both servers’ Proactivity settings. The Archive sidebar section groups agents without removing them.
6. Refresh [usage](04-usage-import.md) and compare the live report with the rehearsal. Compare message authors, times and text for each agent.

The switch did not run scheduled jobs early. Check each first result for provider or folder access errors. To switch back, pause Custom schedules and exclude Custom from Proactivity first. Review completed jobs and one-time triggers before restoring any original schedules. Keep new conversations on both servers. Moving an agent out of Archive alone does not restore a schedule.

## Correct the sender on imported messages

The same account had a different member ID on each server. The [desktop timeline](../../src/renderer/src/features/conversation/ConversationTimeline.tsx) treated messages with the source ID as another member's messages. It showed a name and a member color. The [phone chat](../../apps/mobile/src/features/chat/model/chat-messages.ts) also checks the member ID.

Match both active memberships to the same account. Check the original agent map, import events, message IDs, text and timestamps. Never infer ownership from a name or email. Leave messages with no member ID, account-based IDs and other members’ messages unchanged.

After those checks, the local repair made this change to each matched message.

```ts
const corrected = {
  ...message,
  senderMember: { ...message.senderMember, id: destinationMemberId },
}
```

The repair used the [conversation writer](../../src/backend/database/conversation-writer.ts) in one transaction on idle Custom. It preserved the thread times and recorded each change for sync. The original server and the app code stayed unchanged. The private backup holds the previous profile.

After a restart, check the [desktop identity](../../src/renderer/src/features/team/reader-identity.ts) and phone display code. Verify message content and order on a copy before enabling the destination.
