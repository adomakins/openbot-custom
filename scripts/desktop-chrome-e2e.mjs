import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { decodeClientBrowserPresence } from "@openbot/contracts/team-protocol/client-browser-v1";
import { Effect } from "effect";
import { DesktopChrome } from "../src/backend/agent/desktop-chrome.ts";
import { OpenBotToolRouter } from "../src/backend/agent/openbot-tool-router.ts";
import { parseBrowserToolCall } from "../src/backend/browser-tools.ts";
import { ClientBrowserHub } from "../src/main/client-browser-hub.ts";
import { decodeSharedChrome } from "../src/preload/computer-use-decoding.ts";

const hub = new ClientBrowserHub({ commandMs: 1000, presenceMs: 60000, reconnectMs: 1000 });
const owner = { id: "owner", name: "Owner" };
const agent = { id: "example", name: "Example", threadId: "main" };
const tab = { id: "7", active: true, title: "Test report", url: "https://example.invalid/report" };
const presence = { sharing: true, tabs: [tab] };
const saved = new Set();
let signedIn = true;
let eligible = true;
const options = {
  browser: hub,
  owner: () => (signedIn ? owner.id : null),
  agents: () => [agent],
  eligible: () => eligible,
  enabled: (member, id) => member === owner.id && saved.has(id),
  save: (_, id, enabled) =>
    Effect.sync(() => {
      if (enabled) saved.add(id);
      else saved.delete(id);
    }),
};
const grants = new DesktopChrome(options);
const setting = (enabled, memberId = owner.id) =>
  Effect.runPromise(grants.settings({ action: "set", agentId: agent.id, memberId, enabled }));
const read = async () => decodeSharedChrome(await Effect.runPromise(grants.settings({ action: "read" })));
let number = 0;
let delivery;
let member = owner;
let mixed = false;
let side = false;
let active = true;
let trusted = true;
let messaging = false;
let stock = false;
let thread = "main";
function send(local = true, sender = owner, overrides = {}) {
  const id = String(++number);
  delivery = {
    id,
    messageId: id,
    recipientAgentId: agent.id,
    sender: { kind: "user" },
    text: "Use the report in Chrome.",
    status: "running",
    turnId: id,
  };
  const task = side
    ? {
        origin: "user",
        taskId: "task",
        agentId: agent.id,
        threadId: thread,
        closedAt: null,
        workflowId: null,
        routineId: null,
        ...overrides,
      }
    : null;
  grants.bind(local ? grants.sender(sender, agent.id) : sender, thread, delivery, task);
}
const snapshot = () => ({ threadId: thread, activeTurnId: active ? delivery.turnId : null });
const router = new OpenBotToolRouter({
  hooks: {
    emitError: (_, error) => {
      throw error;
    },
  },
  clientBrowser: hub,
  desktopChrome: grants,
  fromChrome: () => stock,
  attention: { browserTakeoverBlocks: () => false, linkCardVault: () => Effect.succeed(null), cardVault: () => null },
  browser: {
    userControlTabFor: () => null,
    handleDynamicTool: () => Effect.succeed({ success: true, contentItems: [{ type: "inputText", text: "private" }] }),
  },
  channels: { store: { channelForThread: () => null } },
  tasks: { threadId: () => "side" },
  mailbox: {
    findDeliveriesByTurn: () => (mixed ? [{ delivery }, { delivery: { ...delivery, id: "other" } }] : [{ delivery }]),
    senderMember: () => member,
    messagingOrigin: () => (messaging ? "external" : null),
    taskIdForDelivery: () => (side ? "task" : null),
  },
  conversation: {
    agentForThread: (id) => (id === "child" ? undefined : agent.id),
    publicThreadId: () => thread,
    requireKnownAgent: () => agent,
    historyScope: () => (trusted ? { agentId: agent.id, threadId: thread } : null),
    workingSnapshot: snapshot,
    snapshotWithTurn: snapshot,
  },
  codexSubagentParent: () => ({ agentId: agent.id, threadId: thread, turnId: delivery.turnId }),
});
async function call(tool, args = {}, subagent = false) {
  let result;
  const client = {
    running: true,
    respond: (_, value) => {
      result = value;
    },
    respondError: (_, error) => {
      throw new Error(error.message);
    },
  };
  await Effect.runPromise(
    router.handle(client, {
      id: "test",
      method: "item/tool/call",
      params: {
        threadId: subagent ? "child" : thread,
        turnId: delivery.turnId,
        callId: "call",
        namespace: "openbot_browser",
        tool,
        arguments: args,
      },
    }),
  );
  assert.ok(result);
  return result;
}
async function list(subagent = false) {
  const result = await call("list_tabs", {}, subagent);
  assert.equal(result.contentItems[0].text, "private");
  const data = result.contentItems.find((v) => v.text.startsWith('{"chromeTabs"'));
  return data ? JSON.parse(data.text).chromeTabs : [];
}
const checks = [];
async function denied(name) {
  assert.deepEqual(await list(), [], name);
  assert.equal((await call("snapshot", { tabId })).success, false, name);
  checks.push(name);
}
let mode = "success";
let pending;
let notify;
const commands = [];
hub.subscribe((memberId, session, event) => {
  assert.equal(memberId, owner.id);
  assert.equal(session, "session");
  commands.push(event.command);
  const result = { id: event.id, ok: true, result: { text: "Synthetic content", tab, image: null } };
  if (mode === "hold") {
    pending = result;
    notify();
  } else {
    assert.equal(
      hub.resolve(memberId, session, mode === "deny" ? { id: event.id, ok: false, code: "denied", error: "" } : result),
      true,
    );
  }
  return true;
});
let tabId = "chrome:none:none:7";
try {
  assert.throws(() => decodeClientBrowserPresence({ sharing: true, tabs: Array(51).fill(tab) }));
  assert.throws(() => decodeSharedChrome({ memberId: "a", connection: "ready", agents: [{ enabled: "true" }] }));
  assert.equal((await read()).connection, "offline");
  hub.setPresence(owner.id, "session", presence);
  assert.equal((await read()).connection, "ready");
  send();
  await denied("off by default");
  assert.equal(await setting(true, "other"), null);
  signedIn = false;
  assert.equal(await setting(true), null);
  signedIn = true;
  assert.equal((await setting(true)).agents[0].enabled, true);
  await denied("no retroactive grant");
  send();
  const [shared] = await list();
  assert.equal(shared.title, tab.title);
  tabId = shared.id;
  assert.match(tabId, /^chrome:/u);
  assert.equal((await call("snapshot", { tabId })).success, true);
  assert.equal((await call("click", { tabId, target: { kind: "ref", ref: "e1", revision: 1 } })).success, true);
  assert.deepEqual(
    commands.map((command) => command.kind),
    ["snapshot", "click"],
  );
  assert.equal((await call("snapshot", { tabId: `${tabId.slice(0, -1)}8` })).success, false);
  assert.equal(commands.length, 2);
  checks.push("main list and control", "unlisted tab", "owner-only settings", "wire limit");
  mode = "deny";
  assert.equal((await call("click", { tabId, target: { kind: "ref", ref: "e1", revision: 1 } })).success, false);
  assert.equal(commands.length, 3);
  mode = "success";
  const target = { kind: "ref", ref: "e1", revision: 1 };
  assert.throws(() => parseBrowserToolCall("click", { tabId: "private", target }));
  assert.deepEqual(commands[1].target, { ref: "e1" });
  assert.equal((await call("type", { tabId, target, text: "Example" })).success, true);
  assert.equal(commands.at(-1).kind, "type");
  assert.equal((await call("click", { tabId, target: { ...target, revision: 0 } })).success, false);
  checks.push("stock element IDs isolated to Chrome");
  checks.push("site denial without retry");
  mode = "success";
  side = true;
  thread = "side";
  await denied("thread mismatch");
  for (const [name, overrides] of [
    ["delegated side thread", { origin: "agent" }],
    ["routine thread", { routineId: "scheduled" }],
    ["workflow thread", { workflowId: "workflow" }],
    ["archived thread", { closedAt: "closed" }],
  ]) {
    send(true, owner, overrides);
    await denied(name);
  }
  send();
  assert.equal((await list())[0].id, tabId);
  assert.equal((await call("snapshot", { tabId })).success, true);
  checks.push("user side thread");
  assert.deepEqual(await list(true), []);
  assert.equal((await call("snapshot", { tabId }, true)).success, false);
  checks.push("subagent");
  for (const [name, set] of [
    [
      "mixed turn",
      (v) => {
        mixed = v;
      },
    ],
    [
      "wrong client",
      (v) => {
        trusted = !v;
      },
    ],
    [
      "inactive turn",
      (v) => {
        active = !v;
      },
    ],
    [
      "shared agent",
      (v) => {
        eligible = !v;
      },
    ],
    [
      "signed out",
      (v) => {
        signedIn = !v;
      },
    ],
    [
      "messaging",
      (v) => {
        messaging = v;
      },
    ],
    [
      "wrong member",
      (v) => {
        member = v ? { id: "other" } : owner;
      },
    ],
  ]) {
    set(true);
    await denied(name);
    set(false);
  }
  delivery.text = "Changed";
  await denied("edited request");
  send(false);
  await denied("remote same member");
  stock = true;
  assert.equal((await list())[0].id, tabId);
  stock = false;
  checks.push("stock extension origin still supported");
  for (const kind of ["routine", "agent"]) {
    send();
    delivery.sender = { kind };
    await denied(kind);
  }
  send();
  hub.setPresence(owner.id, "second", presence);
  assert.equal((await read()).connection, "multiple");
  await denied("ambiguous session");
  hub.sessionEnded("second");
  await denied("old session after ambiguity");
  send();
  hub.connectionLost("session");
  hub.connectionBack(owner.id, "session");
  await denied("reconnect");
  send();
  grants.cancel(delivery.id);
  await denied("cancelled");
  send();
  await list();
  grants.end(agent.id, delivery.turnId);
  await denied("completed");
  send();
  mode = "hold";
  const sent = new Promise((resolve) => {
    notify = resolve;
  });
  const waiting = call("snapshot", { tabId });
  await sent;
  await setting(false);
  assert.equal((await waiting).success, false);
  assert.equal(hub.resolve(owner.id, "session", pending), false);
  await setting(true);
  await denied("revoke pending and re-enable");
  send();
  grants.clear();
  await denied("restart");
  send();
  hub.setPresence(owner.id, "session", { sharing: false, tabs: [] });
  await denied("sharing off");
  const report = `${JSON.stringify({ passed: checks.length, checks })}\n`;
  await mkdir(".openbot-build/desktop-chrome-e2e", { recursive: true });
  await writeFile(".openbot-build/desktop-chrome-e2e/report.json", report);
  process.stdout.write(report);
} finally {
  hub.dispose();
}
