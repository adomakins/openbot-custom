# 09. Open the main chat from the sidebar

This implements [Phase 9, item 01](../openbot-custom.md#01-sidebar-navigation) in the desktop renderer.
It applies to local and joined servers. The web client keeps its existing navigation.

| Action | Result |
| --- | --- |
| Select the current agent from any side thread | Open main chat in one click. Keep the side tab and its draft. |
| Return to an agent with an automatic preview or a manual list | Open its main chat. |
| Collapse a list while a thread is active | Keep the thread selected until you click the agent or another chat. |
| Return to a collapsed agent from another chat | Resume its last conversation with the existing priority for threads that need attention. |
| Select a thread or use the chevron | The thread opens only that conversation. The chevron only toggles the list. |

## How it works

[SidebarAgentThreads](../../packages/ui/src/features/sidebar/SidebarAgentThreads.tsx) reports the same
`visible()` value it uses for the chevron to [SidebarAgentRow](../../packages/ui/src/features/sidebar/SidebarAgentRow.tsx).
This includes the [automatic preview](08-active-threads.md) and manual expansion. A hover card does not count.
The [selection callback](../../packages/ui/src/features/sidebar/sidebar-types.ts) accepts an optional list state.
Pinned shortcuts and rows without a thread model omit it.

[WorkspaceSidebar](../../src/renderer/src/features/sidebar/WorkspaceSidebar.tsx) uses this handler for the sidebar.

```ts
const openAgentRow: SidebarProps["onSelectAgent"] = (agentId, threadList) => {
  if (agentId === activeAgentId() || threadList === "expanded") return selectAgent(agentId, MAIN_THREAD_ID);
  return openAgent(agentId);
};
```

The active ID also identifies the current agent when a narrow window shows the sidebar over the chat.
[selectAgent](../../src/renderer/src/navigation.tsx) opens the requested tab without closing the other tabs.
For other collapsed agents, [sideThreadToOpen](../../src/renderer/src/features/agents/agent-thread-attention.ts)
still checks waiting threads, the special newest-thread rule and unread replies.
Numbered and neighbor shortcuts still call `openAgent` directly. Thread buttons pass their own ID.

## Verification

Use `OPENBOT_STORYBOOK_CHECK=true bun run storybook` with
[Conversation / Agent threads](../../src/renderer/stories/AgentThreads.stories.tsx) and synthetic data.

1. In **Tabs**, leave automatic previews on. Select **Competitor scan**. Verify **Working** and
   **All threads** are visible. Click Chief once. Verify the main tab opens and the preview stays open.
   Repeat from Research with the preview still visible.
2. Reopen the running thread. Collapse the list. Switch to Research and back. Verify the thread resumes.
   Click Chief again. Verify main opens and the list stays collapsed.
3. Expand manually. Select **Release notes draft** and type a draft without sending it.
   Switch to Research and back. Verify main opens. Reopen the tab and verify the draft.
   Use Space and Enter on the chevron and agent. Only agent activation should open main.
   Check focus on the agent. Right-click the agent from the thread and check the menu without navigation.
4. In **Unread Threads**, return from Research during a preview and after **All threads**.
   Main should open with all four replies unread. Collapse, leave and return. Verify **Competitor scan**
   opens with three replies left. Click Chief. Verify main opens and the count stays at three.
5. At 520 px, use **Agents** to show the sidebar. Return to collapsed Chief from Research.
   From the resumed thread, select **Agents** and then Chief. Verify main opens.

On 2026-12-21 the combined Storybook preview passed these checks in the OpenBot browser.
Native shortcuts were reviewed in source. Verify them and live joined servers after integration.
The [test rules](../../AGENTS.md#tests) reserve Vitest for protected areas.

### Repeat the automatic preview and collapse check

Run this in the OpenBot browser on a fresh **Tabs** story in a wide window with automatic previews on.

```js
const toggle = '[data-chat-id=chief] .sidebar-threads-toggle';
const chief = '[data-chat-id=chief] .agent-row';
const research = '[data-chat-id=research] .agent-row';
const running = '[data-chat-id=chief] .sidebar-thread-item:first-child .sidebar-thread-row';
const checks = [];
async function check(target, agent, thread, expanded) {
  await click(target);
  const state = await evaluate(() => [
    document.querySelector('.agent-row[aria-pressed=true]')?.closest('[data-chat-id]')?.dataset.chatId,
    document.querySelector('[data-thread-id][aria-selected=true]')?.dataset.threadId ??
      (document.querySelector('.agent-threads-main-key[aria-selected=true]') ? 'main' : null),
    document.querySelector('[data-chat-id=chief] .sidebar-threads-toggle')?.ariaExpanded === 'true'
  ]);
  if (JSON.stringify(state) !== JSON.stringify([agent, thread, expanded])) throw Error(JSON.stringify(state));
  checks.push(state);
}
await waitFor(() => document.querySelector('[data-chat-id=chief] .sidebar-thread-more')?.innerText === 'All threads');
await check(running, 'chief', 'competitors', true);
await check(chief, 'chief', 'main', true);
await check(running, 'chief', 'competitors', true);
await check(research, 'research', null, true);
await check(chief, 'chief', 'main', true);
await check(running, 'chief', 'competitors', true);
await check(toggle, 'chief', 'competitors', false);
await check(research, 'research', null, false);
await check(chief, 'chief', 'competitors', false);
await check(chief, 'chief', 'main', false);
await check(toggle, 'chief', 'main', true);
return checks;
```

## Reconcile with upstream

Compare the row callback, preview visibility, desktop shortcuts and unread priority.
If upstream opens main for the current agent and for any visible list, and resumes a different
collapsed agent, remove the visibility callback, extra selection argument and desktop wrapper
together. Repeat the checks above before retiring the change.
