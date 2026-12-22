import { DESKTOP_TAB_PATH, DESKTOP_TAB_PORT, parseDesktopTabFrame } from "@openbot/contracts/browser-extension";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  CLIENT_BROWSER_PRESENCE_TTL_MS,
  type ClientBrowserCommand,
  decodeClientBrowserCommand,
} from "@openbot/contracts/team-protocol/client-browser-v1";
import {
  type BrowserAsk,
  DESKTOP_GUARD_MESSAGE,
  decodeSites,
  PRESENCE_KEY,
  SHARING_ENABLED_KEY,
  SITES_KEY,
} from "./client-browser-messages";
import { readSharingEnabled, SESSION_KEY } from "./extension-storage";

type Selected = { id: number; windowId: number; url: string; title: string; site: string };
export type TabPrompt =
  | { stage: "confirm"; agent: string; title: string; site: string }
  | { stage: "active" }
  | { stage: "ask"; ask: BrowserAsk }
  | { stage: "ended" };
type PageInput = { url: string; nonce: string; command: ClientBrowserCommand | null };

function inDocument({ url, nonce, command }: PageInput) {
  if (window !== window.top || location.href !== url || document.visibilityState !== "visible") return null;
  const state = globalThis;
  if (!command) {
    state.openbotDesktop = { nonce, refs: new Map(), next: 0 };
    return "";
  }
  const grant = state.openbotDesktop;
  if (grant?.nonce !== nonce) return null;
  if (command.kind === "scroll") {
    window.scrollBy({ left: command.deltaX, top: command.deltaY, behavior: "instant" });
    return "Scrolled.";
  }
  if (command.kind === "click" && "ref" in command.target) {
    const details = grant.refs.get(command.target.ref)?.deref();
    if (!details?.isConnected || details.ownerDocument !== document) return null;
    grant.refs.clear();
    details.open = !details.open;
    return "Changed the disclosure.";
  }
  if (command.kind !== "snapshot") return null;
  grant.refs.clear();
  const lines: string[] = [];
  let size = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let visited = 0;
  for (let item = walker.nextNode(); item && size < 36000 && ++visited <= 20000; item = walker.nextNode()) {
    const parent = item.parentElement;
    if (
      !parent ||
      parent.closest(
        "script,style,noscript,iframe,object,embed,template,input,select,textarea,[contenteditable],[hidden],[aria-hidden=true],[autocomplete],[role=textbox],svg,canvas",
      ) ||
      !parent.getClientRects().length ||
      getComputedStyle(parent).visibility !== "visible"
    )
      continue;
    const range = document.createRange();
    range.selectNodeContents(item);
    if (!range.getClientRects().length) continue;
    const text = item.textContent?.trim().slice(0, 2000);
    if (!text) continue;
    const details = parent.closest("summary")?.parentElement;
    if (details instanceof HTMLDetailsElement) {
      const ref = `d${++grant.next}`;
      grant.refs.set(ref, new WeakRef(details));
      lines.push(`[${ref}]`);
    }
    lines.push(text);
    size += text.length + 1;
  }
  return lines.join("\n").slice(0, 40000);
}

function select(tab: chrome.tabs.Tab | undefined): Selected | null {
  if (
    !tab?.active ||
    tab.id === undefined ||
    !tab.url ||
    tab.incognito !== false ||
    tab.pendingUrl ||
    tab.discarded ||
    tab.status !== "complete"
  )
    return null;
  const url = new URL(tab.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    /oauth|authori[sz]e|login|sign[-_]?in|password|checkout|payment/iu.test(url.pathname) ||
    url.searchParams.has("client_id") ||
    /[?#&](?:access_token|id_token|refresh_token|code|token|password|api_key)=/iu.test(tab.url)
  )
    return null;
  return { id: tab.id, windowId: tab.windowId, url: tab.url, title: tab.title ?? "", site: url.origin };
}

async function sharingBlocked(): Promise<boolean> {
  if (await readSharingEnabled()) return true;
  const ack = (await chrome.storage.local.get(PRESENCE_KEY))[PRESENCE_KEY];
  return (
    ack !== undefined &&
    (!isDynamicRecord(ack) ||
      (ack.sharing !== false && (typeof ack.at !== "number" || Date.now() - ack.at < CLIENT_BROWSER_PRESENCE_TTL_MS)))
  );
}

export function connectDesktopTab(
  code: string,
  show: (prompt: TabPrompt) => void,
  notification: (agent: string) => { title: string; body: string },
) {
  if (
    !/^\d{12}$/u.test(code) ||
    !chrome.debugger?.attach ||
    !chrome.tabs?.onReplaced ||
    !chrome.downloads?.onDeterminingFilename
  )
    throw new Error();
  const socket = new WebSocket(`ws://127.0.0.1:${DESKTOP_TAB_PORT}${DESKTOP_TAB_PATH}`);
  let deadline = setTimeout(stop, 120_000);
  const nonce = crypto.randomUUID();
  let selected: Selected | null = null;
  let agent = "";
  let attached = false;
  let context: number | undefined;
  let stopped = false;
  let phase: "pair" | "confirm" | "working" | "ready" = "pair";
  let sequence = 0;
  let authorized: (() => Promise<void>) | undefined;
  let proceed: (() => void) | undefined;
  const updated: chrome.tabs.TabUpdatedListener = (id, change, tab) => {
    if (
      id === selected?.id &&
      (change.url !== undefined || change.status === "loading" || tab.windowId !== selected.windowId)
    )
      stop();
  };
  const removed = (id: number) => {
    if (id === selected?.id) stop();
  };
  const replaced = (_added: number, original: number) => removed(original);
  const activated = (info: { tabId: number; windowId: number }) => {
    if (info.windowId === selected?.windowId && info.tabId !== selected.id) stop();
  };
  const detached = (source: { tabId?: number }) => {
    if (source.tabId === selected?.id) stop();
  };
  const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
    const ack = changes[PRESENCE_KEY]?.newValue;
    if (isDynamicRecord(ack) && ack.sharing !== false) stop();
    if (SHARING_ENABLED_KEY in changes || SESSION_KEY in changes || SITES_KEY in changes) stop();
  };
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(deadline);
    authorized = undefined;
    proceed = undefined;
    socket.close();
    chrome.tabs.onUpdated.removeListener(updated);
    chrome.tabs.onRemoved.removeListener(removed);
    chrome.tabs.onDetached.removeListener(removed);
    chrome.tabs.onReplaced.removeListener(replaced);
    chrome.tabs.onActivated.removeListener(activated);
    chrome.debugger.onDetach.removeListener(detached);
    chrome.storage.onChanged.removeListener(changed);
    window.removeEventListener("pagehide", stop);
    if (attached && selected) void chrome.debugger.detach({ tabId: selected.id }).catch(() => undefined);
    show({ stage: "ended" });
  }
  chrome.tabs.onUpdated.addListener(updated);
  chrome.tabs.onRemoved.addListener(removed);
  chrome.tabs.onDetached.addListener(removed);
  chrome.tabs.onReplaced.addListener(replaced);
  chrome.tabs.onActivated.addListener(activated);
  chrome.debugger.onDetach.addListener(detached);
  chrome.storage.onChanged.addListener(changed);
  window.addEventListener("pagehide", stop);

  function check() {
    if (stopped || socket.readyState !== WebSocket.OPEN) throw new Error();
  }
  async function current(tab: Selected) {
    const now = select(await chrome.tabs.get(tab.id));
    if (
      !now ||
      now.id !== tab.id ||
      now.url !== tab.url ||
      now.windowId !== tab.windowId ||
      (context === undefined && now.title !== tab.title) ||
      (await sharingBlocked())
    )
      throw new Error();
    check();
  }
  async function evaluate(tab: Selected, command: ClientBrowserCommand | null) {
    await current(tab);
    if (context === undefined) throw new Error();
    const input: PageInput = { url: tab.url, nonce, command };
    const response = await chrome.debugger.sendCommand({ tabId: tab.id }, "Runtime.evaluate", {
      contextId: context,
      expression: `(${inDocument.toString()})(${JSON.stringify(input)})`,
      returnByValue: true,
    });
    await current(tab);
    if (
      !isDynamicRecord(response) ||
      response.exceptionDetails ||
      !isDynamicRecord(response.result) ||
      typeof response.result.value !== "string"
    )
      throw new Error();
    return response.result.value;
  }
  async function approve(tab: Selected) {
    phase = "working";
    await current(tab);
    const target = { tabId: tab.id };
    await chrome.debugger.attach(target, "1.3");
    attached = true;
    if (stopped) {
      await chrome.debugger.detach(target);
      return;
    }
    await current(tab);
    const tree = await chrome.debugger.sendCommand(target, "Page.getFrameTree");
    const frame = isDynamicRecord(tree) && isDynamicRecord(tree.frameTree) ? tree.frameTree.frame : null;
    if (!isDynamicRecord(frame) || typeof frame.id !== "string" || frame.url !== tab.url.split("#")[0])
      throw new Error();
    check();
    const world = await chrome.debugger.sendCommand(target, "Page.createIsolatedWorld", {
      frameId: frame.id,
      worldName: `openbot-desktop-${nonce}`,
    });
    if (!isDynamicRecord(world) || typeof world.executionContextId !== "number") throw new Error();
    context = world.executionContextId;
    await evaluate(tab, null);
    check();
    clearTimeout(deadline);
    deadline = setTimeout(stop, 18 * 60_000);
    socket.send(JSON.stringify({ approve: true }));
    phase = "ready";
    show({ stage: "active" });
  }
  async function receive(raw: unknown) {
    if (typeof raw !== "string" || raw.length > 4096) throw new Error();
    const data = parseDesktopTabFrame(raw);
    if (authorized) {
      if (data.execute !== String(sequence)) throw new Error();
      const run = authorized;
      authorized = undefined;
      return run();
    }
    if (phase === "pair") {
      phase = "working";
      if (data.proof !== code.slice(6) || typeof data.agent !== "string" || (await sharingBlocked())) throw new Error();
      code = "";
      agent = data.agent;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const choice = select(tab);
      if (!choice) throw new Error();
      check();
      selected = choice;
      phase = "confirm";
      show({ stage: "confirm", agent, title: choice.title.slice(0, 240), site: choice.site });
      proceed = () => void approve(choice).catch(stop);
      return;
    }
    const tab = selected;
    if (phase !== "ready" || !tab || data.id !== String(++sequence)) throw new Error();
    phase = "working";
    const command = decodeClientBrowserCommand(data.command);
    if (
      (command.kind !== "snapshot" && command.kind !== "scroll" && command.kind !== "click") ||
      command.tabId !== "selected"
    )
      throw new Error();
    const run = async () => {
      const guard = await chrome.runtime.sendMessage({
        kind: DESKTOP_GUARD_MESSAGE,
        site: tab.site,
        agentName: agent,
        action: command.kind,
        ...notification(agent),
      });
      check();
      if (!isDynamicRecord(guard) || guard.guarded !== true) throw new Error();
      const text = await evaluate(tab, command);
      check();
      socket.send(JSON.stringify({ id: data.id, ok: true, result: { text, image: null, tab: null } }));
      phase = "ready";
      show({ stage: "active" });
    };
    const confirm = () => {
      if (stopped || socket.readyState !== WebSocket.OPEN) {
        stop();
        return;
      }
      authorized = run;
      socket.send(JSON.stringify({ check: data.id }));
    };
    const sites = decodeSites((await chrome.storage.local.get(SITES_KEY))[SITES_KEY]);
    check();
    if (sites.includes(tab.site)) return confirm();
    proceed = confirm;
    show({
      stage: "ask",
      ask: {
        id: crypto.randomUUID(),
        site: tab.site,
        agentName: agent,
        kind: "site",
        action: command.kind,
        detail: command.kind === "click" && "ref" in command.target ? command.target.ref : "",
      },
    });
  }
  socket.onopen = () => {
    if (!stopped) socket.send(JSON.stringify({ pair: code.slice(0, 6) }));
  };
  socket.onmessage = (event) => void receive(event.data).catch(stop);
  socket.onclose = socket.onerror = stop;
  return {
    stop,
    allow: () => {
      const run = proceed;
      proceed = undefined;
      run?.();
    },
  };
}
