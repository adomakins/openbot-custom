# 08. Show active threads under each agent

In the Mac app, go to **Settings > General > Conversations > Show active threads automatically**.
The switch is on by default. Turn it off to keep only the manual list and hover card.
This is a display preference for this installation. It applies across servers.
It does not open a chat or mark a reply as read.

## Examples

- A working thread, one queued thread, one approval and one thread waiting for replies give a count of **4**.
  A failed thread stays visible for inspection but does not increase the active count.
  Archive it to remove it from the list.
- If two subagents still run in the current turn, the working row shows **Running 2 subagents**.
  Without a matching conversation in memory, the row shows **Working**.
  The sidebar does not fetch messages for this count or display prompts, commands, steps or error details.
- When a thread finishes, its automatic row goes away. Keyboard focus can keep the row in place until you leave the list.
  Use **All threads** to include earlier conversations. The existing Threads panel also remains available.

## Integration

[WorkspaceSidebar](../../src/renderer/src/features/sidebar/WorkspaceSidebar.tsx) enables the feature for Mac
agents with chat access. [The adapter](../../src/renderer/src/features/agent-threads/sidebar-agent-threads.ts)
uses the existing task list, unread counts, waits and current-turn subagent records.
[Thread items](../../packages/ui/src/features/conversation/threads/thread-items.ts) supply the shared status.
Archived, unlisted and locally hidden threads stay out. Hidden agents, compact rows and read-only snapshots
do not get automatic previews. Pinned avatar tiles keep their existing layout.
[SidebarAgentThreads](../../packages/ui/src/features/sidebar/SidebarAgentThreads.tsx) requests missing lists
when eligible rows enter view. It uses the existing list loader and live updates. It does not poll.
The [styles](../../packages/ui/src/features/sidebar/sidebar-threads.css) use the sidebar width and theme tokens.

[Sidebar scope](../../packages/ui/src/features/sidebar/sidebar-scope.ts) holds three choices per agent.
The absence of a choice allows a preview. A manual collapse suppresses it until the user opens the list
or the sidebar scope ends. Filtering out a row does not reset the choice.

```ts
const agentThreadsOpen = (agentId: string) => threadChoices().get(agentId) === true;
const agentThreadsCollapsed = (agentId: string) => threadChoices().get(agentId) === false;
```

[Sidebar navigation](09-sidebar-navigation.md) and the disclosure's `aria-expanded` use the same
`visible()` value. Both automatic previews and manual lists count as expanded. Clicking the current
agent always opens main chat, even after collapse. Only a different collapsed agent can resume a thread.
Clicking its up arrow hides either list. The down arrow opens the standard list.
**All threads** promotes a preview to a full manual expansion. Neither control selects a chat.

[General settings](../../src/renderer/src/features/settings/SettingsGeneralTab.tsx) and the
[search index](../../src/renderer/src/features/settings/settings-tabs.ts) use the same
[translated key](../../packages/i18n/src/messages/en/sidebar.ts).
[Layout](../../src/renderer/src/layout.tsx) stores only the switch in `openbot:sidebar-active-threads`.
Only the string `false` disables it. Other windows receive storage events.

## Verification

Use [Navigation > Sidebar > Active Threads](../../src/renderer/stories/Sidebar.stories.tsx) in Storybook.
The synthetic tasks go through the renderer adapter. **Finish** and **Restart** change the states.
Check the count, worker summary, approval, queue, awaited replies, failure and completed unread row.
Select a thread. Use **All threads**, then Space on the disclosure. Finish and restart.
The list must stay collapsed. Expand it manually and disable automatic visibility. The list must stay open.

On 2026-12-20 two review passes covered the dark and light themes, narrow widths down to 128 px,
Arabic layout, the unread tab, row selection, completion, restart, manual collapse and opt-out.
The second pass confirmed that Tab reaches **All threads** and then the next agent if work finishes
while a thread has focus. At 128 px the count moves above the avatar to keep the name readable.
The existing search controls can overlap at that width.
In [Settings > SettingsModal > Open](../../src/renderer/stories/SettingsModal.stories.tsx), Space
turned the default-on switch off. It stayed off after reload and Space turned it back on.

Focused checks passed with `bun run typecheck:renderer`, `bun run typecheck:storybook`,
`bun run typecheck:i18n`, `bun run i18n:check` and Biome on the changed source files.
The combined preview also passed [navigation checks](09-sidebar-navigation.md) with simulated data.
Live joined servers and native window behavior still need a check.

## Reconcile with upstream

Compare the sidebar scope, thread status mapping, visibility filters and task loader after an upstream merge.
Keep separate choices for manual expansion and automatic visibility. Both must open main chat on agent selection.
If upstream supplies equivalent behavior, remove the optional activity props, observer, local row rules and
Mac settings wiring. Preserve existing opt-outs if the preference key changes. No server, wire or database
change is needed.
