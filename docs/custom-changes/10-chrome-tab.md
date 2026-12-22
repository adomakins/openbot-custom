# 10. Use signed-in Chrome tabs from desktop chat

The local server owner can let a private agent use existing tabs through the [OpenBot Chrome extension](https://chromewebstore.google.com/detail/openbot/eggdpikcggoicfcfdpdihfkinajchpfj). This expands [roadmap item 04](../openbot-custom.md#04-chrome-tab-access). Each agent starts with access off.

## Set up shared Chrome tabs

1. Sign in as the same owner on the desktop and in the extension. Select the same server. In the extension settings, turn on **Share browser tabs** in just one Chrome session. This already shares tab information with the host. Review any other connected sessions first. Stock 0.93 defaults to sharing unless disabled. The Custom extension defaults to sharing off. Neither enables the new desktop switch automatically.
2. In the main desktop window, open **Settings > Computer Use > Shared Chrome tabs in desktop chat**. Enable the agent. Only agents whose chats are private to the owner qualify. Leave **Use signed-in browser profiles** unchanged. That separate switch controls Computer Use and remote debugging.
3. Send a normal message in the main chat or a side thread you opened. For example, “Use my open Chrome tab for the sales dashboard. Find last week's total.” If several tabs match, identify the one to use. The extension still asks about new sites and sensitive actions. Use **Take over** in Chrome to take control.
4. Turn off the agent switch to revoke desktop access. Turn off **Share browser tabs** in the extension to stop sharing with the server. A command already delivered to Chrome may still run. Revocation blocks further commands and rejects late replies. It cannot undo actions or remove information already in history or sent to a model.

The stock [worker](../../apps/browser-extension/src/client-browser-worker.ts) lists up to 50 eligible web tabs, prioritizing the current and recently used tabs. Titles and sanitized URLs can reach the model before any site prompt. The list does not establish which account is signed in. Ask the agent to verify it before acting. The browser stays signed in on the device running the extension. The stock connection establishes a member and a session, not the physical location of that device.

## Desktop safeguards

- The [owner check and local preference](../../src/main/application-services.ts) bind selected agent IDs to both account and member. The [settings IPC](../../src/main/ipc/computer-use-handlers.ts) and [chat routes](../../src/main/ipc/agent-handlers.ts) require the trusted main desktop frame for this feature. A client payload cannot grant access. The [settings view](../../src/renderer/src/features/computer-use/ComputerUseSetup.tsx) reports sharing status and keeps revocation available if agent visibility changes.
- The [grant service](../../src/backend/agent/desktop-chrome.ts) binds an in-memory marker to a fresh user delivery. The [router](../../src/backend/agent/openbot-tool-router.ts) rechecks the sender, agent, task, active thread, provider client and running turn. Multiple deliveries, edits, messaging, remote requests, other members, routines, workflows, delegated threads and subagents receive no desktop grant. A side thread needs its own eligible send. The [hub](../../src/main/client-browser-hub.ts) invalidates the session marker on ambiguity or disconnect. After reconnect, send a new message. Cancellation, completion, sign-out, restart and disabling the agent end the corresponding grants. Only the preference survives restart.
- The [turn instructions](../../src/backend/agent/delivery-content.ts) tell the model to use the private browser by default and prefer a matching Chrome tab on request. This is an instruction to the model. With the switch on, any eligible turn can call `list_tabs` and see the shared list. There is no keyword filter or per-request code. The switch covers the stock command set, including opening, navigating and closing tabs. The desktop checks listed tab IDs before dispatch and permits the automatic read of a newly opened tab.
- The [Chrome adapter](../../src/backend/agent/client-browser-tools.ts) uses the existing [extension link](../../apps/browser-extension/src/client-browser-link.ts), [site and download approvals](../architecture/integrations.md) and [Take over controls](../../apps/browser-extension/src/client-browser-executor.ts). Chrome click and type accept the extension's `e1` style references separately from private browser references. Refresh the snapshot after page changes. The stock command sends the reference without a revision. No password export, profile copying or new host-side cookie access is involved. The separate Chrome-originated flow remains available through the extension.

## Optional single-tab request

For one restricted, explicitly approved tab, use the matching Custom extension with general sharing off. This option is separate from the stock setup above. It is limited to an idle local main chat and requires the local connection described below.

1. In the main desktop window, type “Summarize the report and expand the section on returns.” Use a plain text draft without files or a quoted reply. Select **+** and **Use one Chrome tab**.
2. In the existing OpenBot side panel on this computer, open Settings. Turn off **Share browser tabs** before selecting a sensitive page. Wait for the change to reach the host. Select the signed-in HTTPS tab. Enter the 12 digits from the desktop dialog in the extension and choose **Check tab**.
3. Check the agent, site and title in Chrome. Choose **Allow once** or deny. The extension attaches its debugger only after approval. Review the draft in the desktop dialog and select **Send**. The extension never needs a copy of the draft.
4. Keep the tab active in its window and the extension settings open. Answer any site prompts in Chrome. Select **Revoke** in chat, in **Settings > Computer Use**, or in Chrome to stop. Revocation prevents new actions and discards late results. It cannot undo a dispatched action or erase text already sent to the provider.

The agent can read rendered text in the top document, scroll and toggle native HTML disclosures. For example, after `list_tabs`, it can use a reference from the most recent `snapshot` as follows.

```ts
const target = { kind: "ref", ref: "d1" };
const args = { tabId: selected.id, target };
```

A general click, link, navigation, frame, form submission, login, payment, screenshot or script is outside this mode. A blocked action must stop. Use a separate request if the page or task changes. No automatic switch to another tab or browser is allowed.

### How the optional connection works

The existing [worker](../../apps/browser-extension/src/client-browser-worker.ts) and [link](../../apps/browser-extension/src/client-browser-link.ts) can send a list of up to 50 tabs to the host. The [Chrome tools](../../src/backend/agent/client-browser-tools.ts) use membership and an eligible turn. That scope is too broad for one local draft. The one-tab flow neither sets the Chrome delivery flag nor posts the selected tab to that list. An existing explicit choice is preserved. Turning it off cannot withdraw information already shared. A recent active presence acknowledgement blocks pairing until cleared or expired.

- The [composer](../../src/renderer/src/features/conversation/ConversationComposer.tsx) and [dialog](../../src/renderer/src/features/conversation/DesktopTabRequest.tsx) check the draft, thread and send state. The [IPC handler](../../src/main/ipc/computer-use-handlers.ts) accepts only the main frame of the main desktop window. The [settings row](../../src/renderer/src/features/computer-use/ComputerUseSetup.tsx) reports availability of a request and can revoke it without showing any tab data.
- The [desktop service](../../src/backend/agent/desktop-tab.ts) listens on `ws://127.0.0.1:43967/openbot/one-tab/v1` only during a request. It checks the Host, path and extension origin format. One connection gets one attempt. The extension presents the first six digits and checks the last six in the response. The code lasts two minutes. This requires a trusted computer and extension. An origin pattern is not a signed extension identity. Keep the code out of chat and logs.
- The [agent service](../../src/backend/agent-service.ts) consumes the ticket once and binds the original send object to its delivery. [Routing](../../src/backend/agent/openbot-tool-router.ts) checks the active provider client, agent, public main thread, running turn, sole original user delivery and exact text. Mixed turns and subagents cannot use the grant. Browser tools for that request remain restricted after revocation. Only an opaque tab ID enters the tool list. A new turn cannot reuse it.
- The [panel](../../apps/browser-extension/src/DesktopTabPanel.tsx) and [extension link](../../apps/browser-extension/src/desktop-tab-link.ts) pin the active tab, window, exact HTTPS URL, top frame, isolated execution context and random document marker. They check the page again before and after an operation. Each command has a sequence number and needs fresh desktop confirmation after any site prompt. There is no reconnect or retry. The extension reads no cookie jar, login store, form values or browser profile. The page text is bounded and passes through host redaction. It can still contain private information in ordinary text. Select a page suitable for the model.
- Existing origin grants are respected. A new site gets **Allow once** or **Deny**. The worker must arm its existing 30-second download check before a page command. The worker receives the origin for this check. A download can still prompt after revocation, including one the user starts on the same site. This gives no further tab control. Other sensitive actions remain unavailable. The original [extension approvals](../architecture/integrations.md) still apply to standard Chrome requests.
- The service drops access on cancel, completion, revoke, disconnect or restart. Switching tabs, navigation, replacement, debugger detachment and closing the panel end the link. The desktop heartbeat expires after 20 seconds of silence. The turn must start in 60 seconds and lasts at most 15 minutes with the tab. One pending command has a 110-second limit. No grant goes to disk. Normal chat history, provider retention, account permissions and any independent browser or Computer Use grants still apply.

## Integration and verification

Build the Custom desktop with its matching preload and contracts. The standard flow needs an existing compatible `client-browser-v1` extension and server. It needs no Developer mode, unpacked extension, extension rebuild, new manifest permission, wire change, phone update, database migration or Computer Use driver. Only the optional one-tab mode needs the Custom extension built from matching sources. Older clients without sharing capabilities stay unavailable.

Run the following checks serially. The [shared Chrome harness](../../scripts/desktop-chrome-e2e.mjs) drives the real router and hub with synthetic messages and a simulated extension. Its report goes under `.openbot-build/desktop-chrome-e2e/`. The [one-tab harness](../../scripts/desktop-tab-e2e.mjs) needs its loopback port free.

```sh
node --import tsx scripts/desktop-chrome-e2e.mjs
bun run check:ui
node --import tsx scripts/desktop-tab-e2e.mjs
bun run test:desktop -- src/main/ipc/define-ipc-group.test.ts src/main/ipc-channel-coverage.test.ts --maxWorkers=1
bun run test:browser-extension-reconnect-backoff
bun run typecheck:node
bun run typecheck:renderer
bun run typecheck:contracts
bun run typecheck:extension
bun run typecheck:storybook
bun run i18n:check
```

The 0.93 review covered 35 shared Chrome scenarios, 27 one-tab scenarios, 19 desktop IPC tests and 19 reconnect checks. The listed type checks and UI foundation check passed. The combined baseline still needs four Indonesian sidebar and usage translations for the catalog check. [Settings previews](../../src/renderer/stories/ComputerUseSetup.stories.tsx) covered a connected extension, multiple sessions, a disabled shared agent, independent switches, pointer and keyboard changes, and one-tab revocation. Before release, check a real approved test profile with a signed-in owner, extension site denial, Take over, disconnect during approval, long names, narrow layouts and screen reader output. No live accounts or tabs were used for these checks.

## Upstream reconciliation

Compare the [upstream proposal](https://github.com/openbot-hub/openbot/issues/17386#issuecomment-7893281263), owner identity rules, delivery lifecycle, tab cap, target references and extension approvals on each merge. Keep the stock wire compatible. If upstream adds equivalent desktop sharing, verify the same isolation and revocation checks before replacing the local permission. Never broaden or silently migrate the saved selection. Retire the optional listener and matching extension panel together only when a replacement preserves one-tab consent.
