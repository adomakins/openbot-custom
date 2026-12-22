import type { DesktopChromeInput, DesktopChromeState } from "@openbot/contracts/browser-extension";
import type { ConversationMessageSender, QueueDelivery } from "@openbot/contracts/ipc";
import { Effect, Semaphore } from "effect";
import type { AgentThreadRecord } from "../agent-threads/agent-thread-store";
import { type ClientBrowser, ClientBrowserFailed } from "./client-browser-tools";

interface DesktopChromeOptions {
  browser: ClientBrowser & { desktopSession(memberId: string): symbol | null };
  owner: () => string | null;
  eligible: (memberId: string, agentId: string) => boolean;
  agents: () => readonly { id: string; name: string }[];
  enabled: (memberId: string, agentId: string) => boolean;
  save: (memberId: string, agentId: string, enabled: boolean) => Effect.Effect<void, { readonly cause: unknown }>;
}

type Scope = {
  agentId: string;
  memberId: string;
  threadId: string;
  delivery: QueueDelivery;
  taskId: string | null;
  turnId: string;
};

type Consent = { memberId: string; agentId: string; session: symbol; controller: AbortController };
type Grant = Consent & { taskId: string | null; threadId: string | null; text: string; turnId?: string };

export class DesktopChrome {
  readonly #options: DesktopChromeOptions;
  readonly #changes = Semaphore.makeUnsafe(1);
  readonly #blocked = new Map<string, symbol>();
  readonly #pending = new WeakMap<object, Consent>();
  readonly #controllers = new Map<string, AbortController>();
  readonly #grants = new Map<string, Grant>();

  constructor(options: DesktopChromeOptions) {
    this.#options = options;
  }

  readonly settings = Effect.fn("DesktopChrome.settings")(function* (
    this: DesktopChrome,
    input: DesktopChromeInput,
  ): Effect.fn.Return<DesktopChromeState, { readonly cause: unknown }> {
    const options = this.#options;
    const memberId = options.owner();
    if (!memberId) return null;
    if (input.action === "set") {
      const { agentId, enabled } = input;
      if (input.memberId !== memberId || !options.agents().some((a) => a.id === agentId)) return null;
      const revision = Symbol();
      this.#blocked.set(agentId, revision);
      if (!enabled) {
        this.#revoke(agentId);
      }
      yield* this.#changes.withPermit(
        Effect.suspend(() => {
          if (options.owner() !== memberId || (enabled && !options.eligible(memberId, agentId)))
            return Effect.fail({ cause: new Error("Chrome access unavailable.") });
          return options.save(memberId, agentId, enabled).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (this.#blocked.get(agentId) === revision) this.#blocked.delete(agentId);
              }),
            ),
          );
        }),
      );
    }
    if (memberId !== options.owner()) return null;
    const count = options.browser.tabs(memberId)?.length ?? 0;
    return {
      memberId,
      connection: count > 1 ? "multiple" : options.browser.desktopSession(memberId) ? "ready" : "offline",
      agents: options.agents().map(({ id, name }) => ({
        id,
        name,
        enabled: options.enabled(memberId, id),
        available: options.eligible(memberId, id),
      })),
    };
  }).bind(this);

  #revoke(agentId: string) {
    this.#controllers.get(agentId)?.abort();
    this.#controllers.delete(agentId);
    for (const [id, grant] of this.#grants) if (grant.agentId === agentId) this.cancel(id);
  }

  clear() {
    for (const id of this.#controllers.keys()) this.#revoke(id);
  }

  #allowed(memberId: string, agentId: string) {
    const options = this.#options;
    return (
      !this.#blocked.has(agentId) &&
      options.enabled(memberId, agentId) &&
      memberId === options.owner() &&
      options.eligible(memberId, agentId)
    );
  }

  sender(sender: ConversationMessageSender | undefined, agentId: string) {
    if (!sender || !this.#allowed(sender.id, agentId)) return sender;
    const session = this.#options.browser.desktopSession(sender.id);
    if (!session) return sender;
    const marked = { ...sender };
    const controller = this.#controllers.get(agentId) ?? new AbortController();
    this.#controllers.set(agentId, controller);
    this.#pending.set(marked, { memberId: sender.id, agentId, session, controller });
    return marked;
  }

  bind(sender: object | undefined, threadId: string | null, delivery: QueueDelivery, task: AgentThreadRecord | null) {
    if (!sender) return;
    const consent = this.#pending.get(sender);
    this.#pending.delete(sender);
    if (
      !consent ||
      (task !== null &&
        (task.origin !== "user" ||
          task.routineId !== null ||
          task.workflowId !== null ||
          task.closedAt !== null ||
          task.threadId !== threadId ||
          task.agentId !== consent.agentId)) ||
      consent.agentId !== delivery.recipientAgentId ||
      delivery.sender.kind !== "user" ||
      consent.controller.signal.aborted ||
      this.#grants.has(delivery.id)
    )
      return;
    this.#grants.set(delivery.id, {
      ...consent,
      controller: new AbortController(),
      taskId: task?.taskId ?? null,
      threadId,
      text: delivery.text,
    });
    for (const key of this.#grants.keys()) {
      if (this.#grants.size <= 200) break;
      this.cancel(key);
    }
  }

  get hasGrants() {
    return this.#grants.size > 0;
  }

  end(agentId: string, turnId: string) {
    for (const [id, grant] of this.#grants) if (grant.agentId === agentId && grant.turnId === turnId) this.cancel(id);
  }

  cancel(deliveryId: string) {
    this.#grants.get(deliveryId)?.controller.abort();
    this.#grants.delete(deliveryId);
  }

  requested(deliveryId: string) {
    const grant = this.#grants.get(deliveryId);
    return grant !== undefined && this.#live(grant);
  }

  #live(grant: Grant) {
    return (
      !grant.controller.signal.aborted &&
      this.#allowed(grant.memberId, grant.agentId) &&
      grant.session === this.#options.browser.desktopSession(grant.memberId)
    );
  }

  access(scope: () => Scope | null) {
    const first = scope();
    if (!first) return null;
    const id = first.delivery.id;
    const grant = this.#grants.get(id);
    if (!grant) return null;
    const valid = () => {
      const current = scope();
      if (!current || !this.#live(grant) || this.#grants.get(id) !== grant) return false;
      const { delivery, turnId, threadId, memberId, agentId } = current;
      return (
        current.taskId === grant.taskId &&
        grant.memberId === memberId &&
        grant.agentId === agentId &&
        delivery.id === id &&
        delivery.recipientAgentId === agentId &&
        delivery.sender.kind === "user" &&
        !delivery.editing &&
        delivery.text === grant.text &&
        delivery.status === "running" &&
        delivery.turnId === turnId &&
        (!grant.turnId || grant.turnId === turnId) &&
        (!grant.threadId || grant.threadId === threadId)
      );
    };
    if (!valid()) return null;
    grant.turnId = first.turnId;
    grant.threadId = first.threadId;
    const hub = this.#options.browser;
    const opened = new Set<string>();
    const denied = () => Effect.fail(new ClientBrowserFailed({ code: "denied", message: "" }));
    const browser: ClientBrowser = {
      tabs: (member) => (member === grant.memberId && valid() ? hub.tabs(member) : null),
      call: (member, chrome, agent, command) =>
        Effect.suspend(() => {
          const shared = browser.tabs(member)?.[0];
          if (
            !shared ||
            shared.chrome !== chrome ||
            agent.id !== grant.agentId ||
            (command.kind !== "open" &&
              !opened.has(command.tabId) &&
              !shared.tabs.some((tab) => tab.id === command.tabId))
          )
            return denied();
          return hub.call(member, chrome, agent, command, grant.session).pipe(
            Effect.flatMap((result) => {
              if (!valid()) return denied();
              if (command.kind === "open" && result.tab) opened.add(result.tab.id);
              return Effect.succeed(result);
            }),
          );
        }),
    };
    return { browser, requesters: [grant.memberId], valid, signal: grant.controller.signal };
  }
}
