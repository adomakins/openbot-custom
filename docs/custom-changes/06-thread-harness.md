# 06. Choose a provider and model per thread

A new thread follows the parent agent until someone chooses a model. On Mac, open **New thread** and use the model picker before sending. In an idle thread use the same picker to change the next turn or reset the choice to the agent default. In the side panel the picker sits above the composer. The controls reuse OpenBot's localized provider and effort menus, keyboard navigation and theme colors.

The thread keeps the agent's identity, workspace, memory and permissions. Switching providers can send the conversation context to that provider. Account selection stays with the host. The agent's main chat, other threads and provider-native subagents keep their own settings.

## Start from a chat

For example, on iPhone ask the parent agent to start a thread called “Review” with a named model and summarize the changes in a specified file. The agent can call `openbot.list_models` and then `openbot.start_task`. This example assumes the host offers the model and effort shown.

```json
{
  "title": "Review",
  "brief": "Summarize the changes in README.md in three bullets.",
  "provider": "codex",
  "model": "gpt-6-luna",
  "reasoningEffort": "medium"
}
```

Omit all three choices to keep following the agent. A model alone selects a unique match or the current model. Specify the provider to resolve ambiguity. With only an effort, the host uses the current model. With a different provider alone it chooses an offered starting model. The host rejects unavailable choices, unsupported effort and providers incompatible with workspace restrictions. Remote changes require manage access.

The host checks a saved choice again at the next turn. If it is unavailable, the thread uses the parent settings for that turn and keeps the choice for recovery. The status above the composer shows what ran. A switch also appears in the thread history and direct task report. An execution error can still stop the turn. Changing an idle thread does not rewrite previous messages.

## Interfaces and code

- [Task contracts](../../packages/contracts/src/ipc-agent-tasks.ts) add optional `runtime` on start and optional `runtime` and `actualRuntime` on tasks. Each contains provider, model and reasoning effort. `agent.setTaskRuntime({ agentId, taskId, runtime: null })` clears the override.
- [Thread controls](../../src/renderer/src/features/conversation/ThreadRuntimeControls.tsx), [drafts](../../src/renderer/src/features/agent-threads/agent-thread-tabs.ts) and the [header](../../src/renderer/src/features/conversation/ConversationHeader.tsx) keep the main chat picker independent.
- [Agent tasks](../../src/backend/agent-tasks/agent-tasks.ts) and the [service](../../src/backend/agent-service.ts) resolve tool arguments and validate choices. The [store](../../src/backend/agent-threads/agent-thread-store.ts) reads the latest creation or runtime event for the host's thread. Old records need no migration.
- [Scheduling](../../src/backend/agent/drain-scheduler.ts), [provider clients](../../src/backend/agent/provider-runtime.ts) and [session handling](../../src/backend/agent/thread-lifecycle.ts) use the thread's effective settings. [Turn handling](../../src/backend/agent/turn-lifecycle.ts) supplies session identity and provider reroutes to usage collection.
- [Protocol 10 extension](../../packages/contracts/src/team-protocol/agent-thread-runtime-v1.ts) and [host routes](../../src/main/team-api/route-agent-tasks.ts) negotiate `agent-thread-runtime-v1`. Hosts without it keep the existing start and follow-up requests. Current iPhone clients omit settings. The host resolves saved choices by agent and thread even when the client receives no runtime fields.

## Verification and upgrades

Run checks one at a time with disposable data. The [service scenario](../../scripts/thread-harness-e2e.ts) uses fake Codex and Claude clients. It covers simultaneous work, defaults, invalid selections, a tool-created thread, follow-ups, restart, session reuse, loss and return of a provider, reset, old wire shapes and usage attribution after a reroute.

```sh
bun scripts/thread-harness-e2e.ts
bun scripts/team-protocol-v10-e2e.ts
bun --preload ./scripts/team-api-routes-e2e-electron.mjs scripts/team-api-routes-e2e.ts
bun run typecheck:node
bun run typecheck:renderer
bun run test:desktop -- src/preload/agent-decoding.test.ts src/preload/agent-event-decoding.test.ts src/main/ipc-channel-coverage.test.ts
```

The isolated checks passed on 2026-12-20. The combined preview switched a draft from Luna to Astra to Fable and restored the parent setting. [Thread controls](../../src/renderer/src/features/conversation/ThreadRuntimeControls.tsx) display the catalog name when available. Check both panel widths, light and dark themes, keyboard focus and reset, and follow up from a current phone. The automated run used no real accounts or devices. Manual context compaction still looks up the parent's provider and may be unavailable for a cross-provider thread.

When updating, compare the [thread proposal](https://github.com/openbot-hub/openbot/issues/20060#issuecomment-7893280989) and [PR 29088](https://github.com/openbot-hub/openbot/pull/29088) with the fork. Check event retention, provider session handoff, tool schemas, model reroute notifications, usage attribution and wire filtering. Keep the latest thread runtime event if upstream compacts the event log. Before retiring this change, map saved choices into any upstream equivalent and repeat the restart and old-client checks.
