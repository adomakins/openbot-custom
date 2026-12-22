# 09. Open the main chat from an expanded agent row

This implements [Phase 9, item 01](../openbot-custom.md#01-sidebar-navigation) in the desktop renderer.
It applies to local and joined servers. The web client keeps its existing navigation.

| Action | Result |
| --- | --- |
| Expand an agent, open a side thread, then select the agent row | Open the main chat. The side thread stays open in its tab. |
| Leave the list expanded, switch agents and select the first agent | Open the first agent's main chat. |
| Collapse the list with a thread active and select the same agent | Keep the active thread. |
| Return to a collapsed agent from another chat | Resume its last conversation with the existing priority for threads that need attention. |
| Select a thread or use the chevron | The thread opens only that conversation. The chevron only toggles the list. |

## How it works

[SidebarAgentRow](../../packages/ui/src/features/sidebar/SidebarAgentRow.tsx) reads
[agentThreadsOpen](../../packages/ui/src/features/sidebar/sidebar-scope.ts) at activation.
Only the chevron changes that state. A hover card or a temporary row for an active thread
does not count as expansion. The [selection callback](../../packages/ui/src/features/sidebar/sidebar-types.ts)
accepts an optional list state. Pinned shortcuts and rows without a thread model omit it.

[WorkspaceSidebar](../../src/renderer/src/features/sidebar/WorkspaceSidebar.tsx) uses this handler for the sidebar.

```ts
const openAgentRow: SidebarProps["onSelectAgent"] = (agentId, threadList) => {
  if (threadList === "expanded") return selectAgent(agentId, MAIN_THREAD_ID);
  if (threadList === "collapsed" && agentChatShown(agentId)) return selectAgent(agentId);
  return openAgent(agentId);
};
```

[selectAgent](../../src/renderer/src/navigation.tsx) leaves the tab unchanged when it gets no tab ID.
This matters because the previous handler reset the current agent to main on a second click.
For other collapsed agents, [sideThreadToOpen](../../src/renderer/src/features/agents/agent-thread-attention.ts)
still checks waiting threads, the special newest-thread rule and unread replies.
Numbered and neighbor shortcuts still call `openAgent` directly. Thread buttons pass their own ID.

## Verification

On 2026-12-20, renderer type checking, focused Biome checks and the whitespace check passed.
`bun run test:related` found no related Vitest files. Use `bun run storybook` with
[Conversation / Agent threads](../../src/renderer/stories/AgentThreads.stories.tsx) to repeat the interaction checks.

1. In **Tabs**, expand Chief. Select **Competitor scan**, then Chief. Verify the main chat opens.
   Select **Release notes draft**, switch to Research and return to Chief. Verify main again.
2. Reopen **Release notes draft** and collapse the list. Verify the thread remains selected after
   clicking Chief and after switching to Research and back.
3. Type a draft without sending it. Expand with Enter. Activate Chief with Enter or Space.
   Verify focus stays on the row and the draft returns when you reopen its thread.
   Right-click the agent and check that the menu opens without switching chats.
4. Select Research from search. Switch to the mock research server and back to Local.
   Verify the list starts collapsed and Chief can resume the thread.
5. In **Unread Threads**, expand Chief and return from Research. Verify main opens and all four
   unread replies remain. Collapse, leave and return. Verify **Competitor scan** opens and three remain.

These checks used the real renderer with mock data. Native shortcuts were reviewed in source.
Repeat the shortcuts in the desktop app after integration. The [test rules](../../AGENTS.md#tests)
reserve Vitest for protected areas. Sidebar navigation uses an interaction check instead.

### Collapsing a running thread

Use a fresh **Tabs** story in a desktop preview. Start with automatic previews on.
Wait for the active row to appear. Before any manual collapse, select **Competitor scan**.
The automatic preview leaves the agent in resume mode. A manual collapse then hides
automatic rows for the session. Use the disclosure to show the full list.

The combined preview passed the automatic selection, manual collapse, resume and
explicit expansion checks on 2026-12-20. Run the following in the OpenBot browser test.
The disclosure reports visible rows. Verify the routing decision from the selected chat.

```js
const toggle = '[data-chat-id=chief] .sidebar-threads-toggle';
const chief = '[data-chat-id=chief] .agent-row';
const research = '[data-chat-id=research] .agent-row';
const running = '[data-chat-id=chief] .sidebar-thread-item:first-child .sidebar-thread-row';
const checks = [];
async function expectChat(agent, thread, expanded) {
  const state = await evaluate(() => [
    document.querySelector('.agent-row[aria-pressed=true]')?.closest('[data-chat-id]')?.dataset.chatId,
    document.querySelector('[data-thread-id][aria-selected=true]')?.dataset.threadId ??
      (document.querySelector('.agent-threads-main-key[aria-selected=true]') ? 'main' : null),
    document.querySelector('[data-chat-id=chief] .sidebar-threads-toggle')?.ariaExpanded === 'true'
  ]);
  if (JSON.stringify(state) !== JSON.stringify([agent, thread, expanded])) throw Error(JSON.stringify(state));
  checks.push(state);
}
await waitFor(() => document.querySelector('[data-chat-id=chief] .sidebar-thread-row')?.getClientRects().length);
await click(running);
await click(chief);
await expectChat('chief', 'competitors', true);
await click(toggle);
await expectChat('chief', 'competitors', false);
await click(chief);
await expectChat('chief', 'competitors', false);
await click(research);
await expectChat('research', null, false);
await click(chief);
await expectChat('chief', 'competitors', false);
await click(toggle);
await expectChat('chief', 'competitors', true);
await click(chief);
await expectChat('chief', 'main', true);
return checks;
```

## Reconcile with upstream

Compare the row callback, the chevron state, the desktop shortcut handlers and the rules for unread
threads. Keep explicit expansion separate from the list of visible threads. If upstream handles
both expanded and collapsed cases, remove the extra callback argument and the desktop wrapper
together. Repeat the checks above before retiring the change.
