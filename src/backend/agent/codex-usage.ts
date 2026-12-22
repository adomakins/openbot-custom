import { isAgentModel, type UsageTokens } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { AgentUsage } from "../database/agent-usage";
import { getRecord, getString } from "../protocol";

interface Owner {
  agentId: string;
  sessionId: string;
  turnId: string;
}

interface Child extends Owner {
  model: string;
  fresh: boolean;
}

type Event =
  | { kind: "link"; child: string; model: string; fresh: boolean; turn: string }
  | { kind: "model"; model: string; turn: string }
  | { kind: "tokens"; total: UsageTokens; last: UsageTokens | null; model: string; turn: string };

function boundedSet<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 1024) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

function childCounter(session: string, thread: string) {
  return JSON.stringify(["codex-child", session, thread]);
}

export class CodexUsage {
  readonly #children = new Map<string, Child>();
  readonly #turns = new Map<string, Child>();
  readonly #pending = new Map<string, Event[]>();

  observe(usage: AgentUsage, method: string, params: unknown, root: Owner | null) {
    const thread = getString(params, "threadId");
    if (!thread) return;
    const turn = getString(params, "turnId") ?? getString(getRecord(params, "turn"), "id") ?? "";
    const item = getRecord(params, "item");
    if ((method === "item/started" || method === "item/completed") && item && turn) {
      const activity = item.type === "subAgentActivity";
      const children =
        activity && (item.kind === "started" || item.kind === "interacted")
          ? [item.agentThreadId]
          : item.type === "collabAgentToolCall" &&
              ["spawnAgent", "resumeAgent", "sendInput"].includes(String(item.tool)) &&
              Array.isArray(item.receiverThreadIds)
            ? item.receiverThreadIds
            : [];
      for (const child of children) {
        if (typeof child !== "string" || !child || child === thread) continue;
        this.#route(usage, thread, root, {
          kind: "link",
          child,
          turn,
          model: isAgentModel(item.model) ? item.model : "",
          fresh: item.tool === "spawnAgent" || item.kind === "started",
        });
      }
    } else if (!root && turn && (method === "turn/started" || method === "model/rerouted")) {
      const model =
        method === "model/rerouted"
          ? getString(params, "toModel")
          : (getString(getRecord(params, "turn"), "model") ?? getString(params, "model"));
      this.#route(usage, thread, null, { kind: "model", turn, model: isAgentModel(model) ? model : "" });
    } else if (!root && method === "thread/tokenUsage/updated") {
      const data = getRecord(params, "tokenUsage");
      const total = codexTokens(getRecord(data, "total"));
      const model = getString(params, "model") ?? getString(data, "model");
      if (total)
        this.#route(usage, thread, null, {
          kind: "tokens",
          turn,
          total,
          last: codexTokens(getRecord(data, "last")),
          model: isAgentModel(model) ? model : "",
        });
    }
  }

  #route(usage: AgentUsage, thread: string, root: Owner | null, event: Event) {
    const key = JSON.stringify([thread, event.turn]);
    const child = this.#turns.get(key) ?? this.#children.get(thread);
    const owner = root ?? child;
    if (!owner) {
      const pending = this.#pending.get(thread) ?? [];
      pending.push(event);
      if (pending.length > 128) pending.shift();
      boundedSet(this.#pending, thread, pending);
      return;
    }
    if (event.kind === "link") {
      const prior = this.#children.get(event.child);
      if (prior && (prior.agentId !== owner.agentId || prior.sessionId !== owner.sessionId)) return;
      if (event.fresh)
        usage.expectChild(owner.agentId, owner.sessionId, owner.turnId, childCounter(owner.sessionId, event.child));
      boundedSet(this.#children, event.child, {
        ...owner,
        model: event.model || prior?.model || "",
        fresh: event.fresh || prior?.fresh === true,
      });
      const pending = this.#pending.get(event.child);
      this.#pending.delete(event.child);
      if (pending) for (const next of pending) this.#route(usage, event.child, null, next);
      return;
    }
    if (!child) return;
    const current = { ...child, model: event.model || child.model || this.#children.get(thread)?.model || "" };
    if (event.turn) boundedSet(this.#turns, key, current);
    if (event.kind === "model") return;
    const previousTokens = current.fresh ? null : event.last && before(event.total, event.last);
    usage.record({
      agentId: current.agentId,
      sessionId: current.sessionId,
      turnId: event.turn ? current.turnId : "baseline",
      provider: "codex",
      model: current.model,
      counterId: childCounter(current.sessionId, thread),
      tokens: event.total,
      previousTokens,
      lastRequestInputTokens: event.last && sum(event.last),
      baseline: !event.turn || (!current.fresh && !previousTokens),
      skipEmpty: true,
      child: true,
    });
  }
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
export function codexTokens(breakdown: DynamicRecord | null): UsageTokens | null {
  if (!breakdown) return null;
  const input = count(breakdown.inputTokens);
  const cached = count(breakdown.cachedInputTokens);
  const written = count(breakdown.cacheWriteInputTokens) ?? 0;
  return {
    uncachedInput: input !== null && cached !== null && cached + written <= input ? input - cached - written : null,
    cachedInput: cached,
    cacheCreation: written,
    output: count(breakdown.outputTokens),
  };
}

export function before(total: UsageTokens, last: UsageTokens): UsageTokens | null {
  const { uncachedInput, cachedInput, cacheCreation, output } = total;
  if (uncachedInput === null || cachedInput === null || cacheCreation === null || output === null) return null;
  if (last.uncachedInput === null || last.cachedInput === null || last.cacheCreation === null || last.output === null)
    return null;
  const earlier = {
    uncachedInput: uncachedInput - last.uncachedInput,
    cachedInput: cachedInput - last.cachedInput,
    cacheCreation: cacheCreation - last.cacheCreation,
    output: output - last.output,
  };
  return Object.values(earlier).every((value) => value >= 0) ? earlier : null;
}

export function sum(tokens: UsageTokens): number | null {
  return tokens.uncachedInput === null || tokens.cachedInput === null || tokens.cacheCreation === null
    ? null
    : tokens.uncachedInput + tokens.cachedInput + tokens.cacheCreation;
}
