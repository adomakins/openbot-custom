import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { Effect } from "effect";
import { WebSocket } from "ws";
import {
  decodeSharingEnabled,
  PRESENCE_KEY,
  SHARING_ENABLED_KEY,
  SITES_KEY,
} from "../apps/browser-extension/src/client-browser-messages.ts";
import { connectDesktopTab as connect } from "../apps/browser-extension/src/desktop-tab-link.ts";
import { DESKTOP_TAB_PATH, DESKTOP_TAB_PORT } from "../packages/contracts/src/browser-extension.ts";
import { DesktopTab } from "../src/backend/agent/desktop-tab.ts";

for (const setting of [undefined, null, false, "true", 1]) assert.equal(decodeSharingEnabled(setting), false);
assert.equal(decodeSharingEnabled(true), true);

const service = new DesktopTab();
const agentId = "sample";
const threadId = "thread";
const text = "Summarize.";
const turnId = "turn";
const delivery = { id: "one", recipientAgentId: agentId, text, turnId, sender: { kind: "user" }, status: "running" };
const scope = { agentId, threadId, turnId, delivery };
const origin = `chrome-extension://${"a".repeat(32)}`;
const url = `ws://127.0.0.1:${DESKTOP_TAB_PORT}${DESKTOP_TAB_PATH}`;
const sample = {
  id: 7,
  windowId: 2,
  title: "Synthetic title",
  url: "https://example.invalid/report?hidden=yes",
  active: true,
  status: "complete",
  incognito: false,
};
let tab = sample;
let sharing = false;
let allowed = false;
let guarded = true;
let presence;
const connectDesktopTab = (code, handler) => connect(code, handler, () => ({ title: "Test", body: "Review" }));
let reads = 0;
let attached = false;
let client;
let prompt;
let sandbox;
const event = () => {
  const set = new Set();
  return {
    addListener: (listener) => set.add(listener),
    removeListener: (listener) => set.delete(listener),
    emit: (...args) => {
      for (const listener of set) listener(...args);
    },
  };
};
const updated = event();
const chrome = {
  downloads: { onDeterminingFilename: event() },
  runtime: {
    sendMessage: async (message) => {
      assert.equal(message.kind, "openbot-desktop-tab-guard");
      assert.equal(message.site, "https://example.invalid");
      assert(!JSON.stringify(message).includes("hidden"));
      return { guarded };
    },
  },
  tabs: {
    query: async (options) => {
      assert.deepEqual(options, { active: true, currentWindow: true });
      return [tab];
    },
    get: async (id) => {
      assert.equal(id, sample.id);
      return tab;
    },
    onActivated: event(),
    onUpdated: updated,
    onRemoved: event(),
    onDetached: event(),
    onReplaced: event(),
  },
  storage: {
    local: {
      get: async () => ({
        [SHARING_ENABLED_KEY]: sharing,
        [PRESENCE_KEY]: presence,
        [SITES_KEY]: allowed ? { "https://example.invalid": "always" } : {},
      }),
    },
    onChanged: event(),
  },
  debugger: {
    onDetach: event(),
    attach: async (target) => {
      assert.deepEqual(target, { tabId: sample.id });
      assert(!attached);
      attached = true;
    },
    detach: async () => {
      attached = false;
    },
    sendCommand: async (target, method, args) => {
      assert.equal(target.tabId, sample.id);
      assert(attached);
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", url: tab.url } } };
      if (method === "Page.createIsolatedWorld") {
        assert.equal(args.frameId, "main");
        return { executionContextId: 42 };
      }
      assert.equal(method, "Runtime.evaluate");
      assert.equal(args.contextId, 42);
      reads++;
      return { result: { value: runInNewContext(args.expression, sandbox) } };
    },
  },
};
Object.assign(globalThis, {
  chrome,
  window: new EventTarget(),
  WebSocket: class extends WebSocket {
    constructor(address) {
      assert.equal(address, url);
      super(address, { origin });
      client = this;
    }
  },
});
function documentFixture() {
  const window = {
    scrollBy: ({ top }) => {
      window.scrolled = top;
    },
  };
  class HTMLDetailsElement {}
  const details = new HTMLDetailsElement();
  details.isConnected = true;
  details.open = false;
  window.top = window;
  const textNode = {
    textContent: "Example report",
    parentElement: {
      closest: (selector) => (window.disclosure && selector === "summary" ? { parentElement: details } : null),
      getClientRects: () => [{}],
    },
  };
  const excluded = { textContent: "PRIVATE", parentElement: { closest: () => ({}) } };
  const document = {
    visibilityState: "visible",
    body: {},
    createTreeWalker: () => {
      const nodes = [textNode, excluded];
      return { nextNode: () => nodes.shift() };
    },
    createRange: () => ({ selectNodeContents: () => {}, getClientRects: () => [{}] }),
  };
  details.ownerDocument = document;
  return {
    details,
    window,
    document,
    location: { href: tab.url },
    NodeFilter: { SHOW_TEXT: 4 },
    getComputedStyle: () => ({ visibility: "visible" }),
    HTMLDetailsElement,
  };
}
async function until(condition) {
  const end = Date.now() + 4000;
  while (!condition()) {
    if (Date.now() > end) throw new Error("Expected transition did not occur");
    await new Promise((resolve) => setImmediate(resolve));
  }
}
const prepare = () => Effect.runPromise(service.prepare(agentId, threadId, text, "Example"));
async function pair() {
  tab = sample;
  prompt = null;
  sandbox = documentFixture();
  const { ticket, code } = await prepare();
  assert(ticket && code);
  assert.equal(
    service.consume(ticket, () => true),
    null,
  );
  assert.equal((await prepare()).state, "busy");
  assert.deepEqual(service.status(), { state: "busy" });
  const link = connectDesktopTab(code, (next) => {
    prompt = next;
  });
  await until(() => prompt?.stage === "confirm");
  assert.equal(prompt.title, sample.title);
  assert.equal(prompt.site, "https://example.invalid");
  assert.equal(service.list(scope), null);
  return { ticket, link };
}
async function active() {
  const { ticket, link } = await pair();
  link.allow();
  await until(() => service.status(ticket).state === "ready");
  const input = service.consume(ticket, () => true);
  assert.equal(input.text, text);
  assert.equal(
    service.consume(ticket, () => true),
    null,
  );
  service.bind({ ...input }, threadId, delivery.id, () => true);
  assert.equal(service.list(scope), null);
  service.bind(input, threadId, delivery.id, () => true);
  assert(!service.list(scope));
  service.started(agentId, threadId, turnId);
  const list = service.list(scope);
  assert(list.success);
  assert(!JSON.stringify(list).includes("example.invalid"));
  assert(!JSON.stringify(list).includes(sample.title));
  const tabId = JSON.parse(list.contentItems[0].text).chromeTabs[0].id;
  return {
    ticket,
    link,
    tabId,
    call: (tool = "snapshot", args = {}, resolve = () => scope) =>
      Effect.runPromise(service.call(resolve, tool, { tabId, ...args })),
  };
}
const idle = () => until(() => service.status().state === "idle" && !attached);
const checks = [];
async function scenario(name, run) {
  try {
    await run();
    checks.push(name);
  } finally {
    guarded = true;
    presence = undefined;
    allowed = false;
    sharing = false;
    service.revoke();
    if (client) await until(() => client.readyState === WebSocket.CLOSED && !attached);
  }
}
await scenario("web origin rejected", async () => {
  assert((await prepare()).ticket);
  const bad = new WebSocket(url, { origin: "https://example.invalid" });
  const [error] = await once(bad, "error");
  assert.match(error.message, /401/);
});
await scenario("port conflict and older extension timeout", async () => {
  const { ticket } = await prepare();
  assert(ticket);
  const other = new DesktopTab();
  assert.equal((await Effect.runPromise(other.prepare(agentId, threadId, text, "Other"))).state, "failed");
  const now = Date.now;
  const start = now();
  try {
    for (let ms = 10000; ms < 120000; ms += 10000) {
      Date.now = () => start + ms;
      assert.equal(service.status(ticket).state, "pairing");
    }
    Date.now = () => start + 121000;
    assert.equal(service.status(ticket).state, "idle");
    assert.equal(
      service.consume(ticket, () => true),
      null,
    );
  } finally {
    Date.now = now;
  }
});
await scenario("wrong host proof", async () => {
  const { code } = await prepare();
  assert(code);
  connectDesktopTab(`${code.slice(0, 6)}${code.endsWith("000000") ? "111111" : "000000"}`, () => {});
  await idle();
});
await scenario("wrong code", async () => {
  const { code } = await prepare();
  assert(code);
  connectDesktopTab(`000000${code.slice(6)}`, () => {});
  await idle();
});
await scenario("deny before attach", async () => {
  const { link } = await pair();
  link.stop();
  await idle();
  assert.equal(reads, 0);
});
await scenario("tab replaced during consent", async () => {
  const { link } = await pair();
  tab = { ...sample, id: 8 };
  link.allow();
  await idle();
  assert.equal(reads, 0);
});
await scenario("scope, replay, restrictions and site authorization", async () => {
  const { call, link } = await active();
  for (const other of [
    { threadId: "other" },
    { agentId: "other" },
    { turnId: "other" },
    { delivery: { ...delivery, id: "other" } },
    { delivery: { ...delivery, text: "edited" } },
    { delivery: { ...delivery, status: "completed" } },
  ]) {
    assert.equal(service.list({ ...scope, ...other }), null);
    assert.equal((await call("snapshot", {}, () => ({ ...scope, ...other }))).success, false);
  }
  assert.equal((await call("snapshot", { tabId: "chrome:desktop:other" })).success, false);
  for (const tool of [
    "open",
    "navigate",
    "screenshot",
    "close_tab",
    "type",
    "press",
    "run_script",
    "evaluate",
    "submit_secret",
  ])
    assert.equal((await call(tool)).success, false);
  const result = call();
  await until(() => prompt.stage === "ask");
  assert.equal(reads, 1);
  link.allow();
  assert.deepEqual((await result).contentItems, [{ type: "inputText", text: "Example report" }]);
  client.send(JSON.stringify({ id: "1", ok: true, result: { text: "replayed", tab: null, image: null } }));
  await idle();
});
await scenario("site denial", async () => {
  const { call, link } = await active();
  const result = call();
  await until(() => prompt.stage === "ask");
  link.stop();
  assert.equal((await result).success, false);
  await idle();
});
for (const reason of ["revoke", "cancel", "complete", "disconnect", "navigate", "context", "mixed"]) {
  await scenario(`${reason} with pending approval`, async () => {
    const { call, link, ticket } = await active();
    const before = reads;
    let valid = true;
    const result = call("snapshot", {}, () => (valid ? scope : null));
    await until(() => prompt.stage === "ask");
    if (reason === "revoke") service.revoke(ticket);
    if (reason === "cancel") service.cancel(delivery.id);
    if (reason === "complete") service.end(agentId, turnId);
    if (reason === "disconnect") client.terminate();
    if (reason === "navigate") updated.emit(tab.id, { url: "https://other.invalid/" }, tab);
    if (reason === "context") {
      sandbox = documentFixture();
      link.allow();
    }
    if (reason === "mixed") {
      valid = false;
      link.allow();
    }
    assert.equal((await result).success, false);
    if (reason !== "context") assert.equal(reads, before);
    await idle();
    assert.equal(service.list(scope), null);
    assert.equal(
      service.consume(ticket, () => true),
      null,
    );
  });
}
await scenario("send refused when the thread is no longer idle", async () => {
  const { ticket, link } = await pair();
  link.allow();
  await until(() => service.status(ticket).state === "ready");
  assert.equal(
    service.consume(ticket, () => false),
    null,
  );
  await idle();
});
await scenario("existing site grant, scrolling, disclosure and stale ref", async () => {
  allowed = true;
  const { call } = await active();
  sandbox.window.disclosure = true;
  assert((await call("scroll", { deltaY: 80 })).success);
  assert.equal(sandbox.window.scrolled, 80);
  const ref = { target: { kind: "ref", ref: "d1" } };
  assert.match((await call()).contentItems[0].text, /d1/);
  assert((await call("click", ref)).success);
  assert.equal(sandbox.details.open, true);
  assert.match((await call()).contentItems[0].text, /d2/);
  assert.equal((await call("click", ref)).success, false);
  assert.equal(sandbox.details.open, true);
  await idle();
});
await scenario("concurrent calls and site change", async () => {
  const { call } = await active();
  const first = call();
  await until(() => prompt.stage === "ask");
  assert.equal((await call()).success, false);
  chrome.storage.onChanged.emit({ [SITES_KEY]: {} });
  assert.equal((await first).success, false);
  await idle();
});
await scenario("required download guard unavailable", async () => {
  allowed = true;
  guarded = false;
  const { call } = await active();
  const before = reads;
  assert.equal((await call("scroll", { deltaY: 20 })).success, false);
  await idle();
  assert.equal(reads, before);
});
await scenario("tab replacement event", async () => {
  await active();
  chrome.tabs.onReplaced.emit(8, tab.id);
  await idle();
});
await scenario("different active tab", async () => {
  await active();
  chrome.tabs.onActivated.emit({ tabId: 8, windowId: tab.windowId });
  await idle();
});
await scenario("disconnect from desktop and expired ticket", async () => {
  const { ticket } = await active();
  const now = Date.now;
  try {
    Date.now = () => now() + 21_000;
    assert.equal(service.list(scope), null);
    assert.equal(service.status(ticket).state, "idle");
  } finally {
    Date.now = now;
  }
  await idle();
});
await scenario("absolute expiry despite regular polling", async () => {
  const { ticket } = await active();
  const now = Date.now;
  const start = now();
  try {
    for (let ms = 10000; ms < 900000; ms += 10000) {
      Date.now = () => start + ms;
      assert.equal(service.status(ticket).state, "active");
    }
    Date.now = () => start + 901000;
    assert.equal(service.list(scope), null);
    assert.equal(service.status(ticket).state, "idle");
  } finally {
    Date.now = now;
  }
  await idle();
});
await scenario("new turn and restart cannot reuse the grant", async () => {
  const { ticket, tabId } = await active();
  service.started(agentId, threadId, "second");
  await idle();
  const fresh = new DesktopTab();
  assert.equal(
    fresh.consume(ticket, () => true),
    null,
  );
  assert.equal(fresh.list(scope), null);
  const replacement = await active();
  assert.equal((await replacement.call("snapshot", { tabId })).success, false);
  service.revoke(ticket);
  assert.equal(service.status(replacement.ticket).state, "active");
});
await scenario("invalid page and sign-in refused", async () => {
  for (const url of ["http://example.invalid", "https://example.invalid/login", "chrome://settings"]) {
    tab = { ...sample, url };
    const { code } = await prepare();
    assert(code);
    connectDesktopTab(code, () => {});
    await idle();
  }
});
await scenario("legacy presence still advertised", async () => {
  const { link } = await pair();
  presence = { sharing: true, at: Date.now(), tabs: 1 };
  link.allow();
  await idle();
});
await scenario("legacy sharing blocks approval", async () => {
  const { link } = await pair();
  sharing = true;
  link.allow();
  await idle();
});
await mkdir(".openbot-build", { recursive: true });
const report = `${JSON.stringify({ checks }, null, 2)}\n`;
await writeFile(".openbot-build/desktop-tab-e2e.json", report);
process.stdout.write(report);
