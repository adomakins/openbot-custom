# 10. Use one signed-in Chrome tab from desktop chat

This implements [roadmap item 04](../openbot-custom.md#04-chrome-tab-access) for an existing, idle main chat on the local desktop. It needs a matching Custom extension. The extension is built locally and requires a separate installation.

## Set up Chrome

In Chrome, open **Extensions > Manage Extensions**. Enable **Developer mode** and select **Load unpacked**. Select the folder that contains the Custom `manifest.json`. Keep it in place. Use the extension named **OpenBot Custom**. Sign in and select the Custom server. The app approval method can reject unpacked extension IDs. The extension also offers **Use an email code instead**. Live sign-in has not been tested.

The [sharing preference](../../apps/browser-extension/src/client-browser-messages.ts) enables broad sharing only for an explicit saved `true`. A new install starts with it off. Each installed extension has separate settings. Check any other extensions that can already see your tabs.

## Example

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

## Why a local connection

The existing [worker](../../apps/browser-extension/src/client-browser-worker.ts) and [link](../../apps/browser-extension/src/client-browser-link.ts) can send a list of up to 50 tabs to the host. The [Chrome tools](../../src/backend/agent/client-browser-tools.ts) use membership and Chrome-originated deliveries. That scope is too broad for one local draft. The Custom flow neither sets the Chrome delivery flag nor posts the selected tab to that list. An existing explicit choice is preserved. Turning it off cannot withdraw information already shared. A recent active presence acknowledgement blocks pairing until cleared or expired.

- The [composer](../../src/renderer/src/features/conversation/ConversationComposer.tsx) and [dialog](../../src/renderer/src/features/conversation/DesktopTabRequest.tsx) check the draft, thread and send state. The [IPC handler](../../src/main/ipc/computer-use-handlers.ts) accepts only the main frame of the main desktop window. The [settings row](../../src/renderer/src/features/computer-use/ComputerUseSetup.tsx) reports availability of a request and can revoke it without showing any tab data.
- The [desktop service](../../src/backend/agent/desktop-tab.ts) listens on `ws://127.0.0.1:43967/openbot/one-tab/v1` only during a request. It checks the Host, path and extension origin format. One connection gets one attempt. The extension presents the first six digits and checks the last six in the response. The code lasts two minutes. This requires a trusted computer and extension. An origin pattern is not a signed extension identity. Keep the code out of chat and logs.
- The [agent service](../../src/backend/agent-service.ts) consumes the ticket once and binds the original send object to its delivery. [Routing](../../src/backend/agent/openbot-tool-router.ts) checks the active provider client, agent, public main thread, running turn, sole original user delivery and exact text. Mixed turns and subagents cannot use the grant. Browser tools for that request remain restricted after revocation. Only an opaque tab ID enters the tool list. A new turn cannot reuse it.
- The [panel](../../apps/browser-extension/src/DesktopTabPanel.tsx) and [extension link](../../apps/browser-extension/src/desktop-tab-link.ts) pin the active tab, window, exact HTTPS URL, top frame, isolated execution context and random document marker. They check the page again before and after an operation. Each command has a sequence number and needs fresh desktop confirmation after any site prompt. There is no reconnect or retry. The extension reads no cookie jar, login store, form values or browser profile. The page text is bounded and passes through host redaction. It can still contain private information in ordinary text. Select a page suitable for the model.
- Existing origin grants are respected. A new site gets **Allow once** or **Deny**. The worker must arm its existing 30-second download check before a page command. The worker receives the origin for this check. A download can still prompt after revocation, including one the user starts on the same site. This gives no further tab control. Other sensitive actions remain unavailable. The original [extension approvals](../architecture/integrations.md) still apply to standard Chrome requests.
- The service drops access on cancel, completion, revoke, disconnect or restart. Switching tabs, navigation, replacement, debugger detachment and closing the panel end the link. The desktop heartbeat expires after 20 seconds of silence. The turn must start in 60 seconds and lasts at most 15 minutes with the tab. One pending command has a 110-second limit. No grant goes to disk. Normal chat history, provider retention, account permissions and any independent browser or Computer Use grants still apply.

## Integration and verification

Build the desktop from the same source. Build the existing extension with `bun run --cwd apps/browser-extension build`. Review the [generated manifest settings](../../apps/browser-extension/vite.config.ts) and load the resulting extension in a separate approved test profile. The signed-in extension needs an online host with `client-browser-v1`, the existing debugger and downloads permissions and access to the local socket. No new manifest permission, Team API change, phone update, migration or server deployment is required. The local socket and main-window consent are specific to this desktop. Joined servers, secondary windows, side threads, mobile and web have no entry point. An older extension cannot pair. The private browser and ordinary sends retain their defaults.

Run focused checks one at a time from the repository root. The [synthetic harness](../../scripts/desktop-tab-e2e.mjs) uses the real loopback service, a simulated extension API and a synthetic page. It needs the local port free.

```sh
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

On 2026-12-20, 27 synthetic scenarios, 18 desktop tests and 19 reconnect checks passed. The listed type and localization checks passed. New text is available in English, German, Spanish, French and Polish with catalog fallback elsewhere. Two reviews covered consent, denial, competing scopes, replay, expiry, pending actions, revocation, replacement, compatibility, focus, labels and wrapping. The isolated Storybook server served the [draft](../../src/renderer/stories/ComposerStack.stories.tsx), [settings](../../src/renderer/stories/ComputerUseSetup.stories.tsx) and [extension](../../apps/browser-extension/src/stories/ExtensionSettings.stories.tsx) previews. The combined preview rejected an empty request and showed pairing, confirmation, send and revocation for a simulated draft. The extension panel rendered at 360 px. Both production packages built locally. Live tab, account, phone, provider, keyboard use, screen reader output, Chrome policy, debugger behavior and real download prompts still need an approved integration check. Check narrow layouts, dark mode, long site names, denial with a pending action and a second thread before release.

## Upstream reconciliation

Compare the [upstream proposal](https://github.com/openbot-hub/openbot/issues/17386#issuecomment-7893281263) and current extension, routing and delivery lifecycle on each merge. Preserve the support window for existing clients. If upstream adds equivalent desktop approval, verify single-tab visibility, exact delivery binding, no fallback, sensitive prompts and every expiry case first. Retire the local listener, IPC, panel controls and temporary routing together after both components can use the replacement. No stored grants need conversion.
