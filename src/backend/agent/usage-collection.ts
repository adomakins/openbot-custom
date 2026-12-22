import { randomUUID } from "node:crypto";
import { accountUsageCoversModel, isKeyOnlyProvider } from "@openbot/contracts/agent-providers";
import { type AgentSummary, isAgentModel, type UsageTokens, WORKFLOWS_USAGE_ID } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import type { AgentUsage } from "../database/agent-usage";
import type { ProviderSession } from "../database/provider-sessions";
import { getRecord, getString } from "../protocol";
import { before, CodexUsage, codexTokens, sum } from "./codex-usage";

const logger = createOpenBotLogger("usage-collection");
const GROK_USD_TICKS = 10_000_000_000;

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function collectProviderUsage(
  usage: AgentUsage,
  agent: Pick<AgentSummary, "id" | "model">,
  session: Pick<ProviderSession, "id" | "provider" | "createdAt">,
  method: string,
  params: unknown,
): void {
  const executionModel =
    getString(getRecord(params, "turn"), "model") ?? getString(params, "model") ?? getString(params, "requestedModel");
  if (method === "turn/started") {
    const turnId = getString(getRecord(params, "turn"), "id");
    if (turnId)
      usage.startTurn(
        agent.id,
        session.id,
        turnId,
        session.provider,
        isAgentModel(executionModel) ? executionModel : agent.model,
      );
    if (session.provider === "antigravity") usage.antigravitySubagentUsageSince();
    return;
  }
  if (method === "model/rerouted") {
    const turnId = getString(params, "turnId");
    const model = getString(params, "toModel");
    if (turnId && isAgentModel(model)) usage.reroute(agent.id, session.id, turnId, model);
    return;
  }
  if (method !== "thread/tokenUsage/updated" && method !== "openbot/usage") return;
  const turnId = getString(params, "turnId") ?? "baseline";
  if (session.provider === "codex") {
    const tokenUsage = getRecord(params, "tokenUsage");
    const tokens = codexTokens(getRecord(tokenUsage, "total"));
    const actual = getString(tokenUsage, "model") ?? executionModel;
    if (!tokens) return;
    if (isAgentModel(actual)) usage.reroute(agent.id, session.id, turnId, actual);
    const last = codexTokens(getRecord(tokenUsage, "last"));
    const previousTokens = last && before(tokens, last);
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model: isAgentModel(actual) ? actual : (usage.turnModel(agent.id, session.id, turnId) ?? agent.model),
      counterId: `${session.id}:codex:cache-writes`,
      skipEmpty: true,
      previousTokens,
      lastRequestInputTokens: last && sum(last),
      tokens,
      baseline: turnId === "baseline" || !previousTokens,
    });
    return;
  }
  if (session.provider === "claude") {
    const models = getRecord(params, "modelUsage") ?? {};
    const counterId = getString(params, "counterId");
    if (!counterId || !isDynamicRecord(params)) return;
    const turnModels = getRecord(params, "turnModelUsage") ?? {};
    const resumed = params.resumed === true;
    const names = new Set(Object.keys(models));
    const requests = new Map<string, DynamicRecord>();
    const ambiguous = new Set<string>();
    for (const [name, counts] of Object.entries(turnModels)) {
      if (!isAgentModel(name) || !isDynamicRecord(counts)) continue;
      const plain = name.replace(/\[1m\]$/, "");
      const matches = Object.hasOwn(models, name)
        ? [name]
        : Object.keys(models).filter(
            (key) => key.replace(/\[1m\]$/, "") === plain || getString(models[key], "canonicalModel") === plain,
          );
      const key = matches[0] ?? name;
      if (matches.length > 1 || requests.has(key)) {
        for (const candidate of matches) ambiguous.add(candidate);
        continue;
      }
      names.add(key);
      requests.set(key, counts);
    }
    const main = [...requests].filter(([key, counts]) => counts.child !== true && !ambiguous.has(key));
    const actual = main.length === 1 ? main[0]?.[0] : undefined;
    if (isAgentModel(actual)) usage.reroute(agent.id, session.id, turnId, actual);
    for (const model of names) {
      if (!isAgentModel(model)) continue;
      const value = getRecord(models, model);
      const turnModel = requests.get(model) ?? null;
      const canonical = getString(value, "canonicalModel");
      const recent = turnModel && claudeRequestTokens(turnModel);
      const tokens = claudeRequestTokens(value ?? {});
      const plain = model.replace(/\[1m\]$/, "");
      usage.record({
        agentId: agent.id,
        sessionId: session.id,
        turnId,
        provider: session.provider,
        model,
        priceModel: isAgentModel(canonical) ? canonical : model,
        counterId: JSON.stringify([session.id, counterId, Object.hasOwn(models, plain) ? model : plain]),
        rebase: resumed,
        previousTokens: resumed ? earlier(tokens, claudeTurnTokens(turnModel)) : null,
        minimum: recent,
        resultId: getString(params, "resultId"),
        requestTokens: Array.isArray(turnModel?.requests)
          ? turnModel.requests.filter(isDynamicRecord).map(claudeRequestTokens)
          : null,
        baseline: false,
        tokens,
        skipEmpty: true,
        child: turnModel?.child === true,
        partial: !value || resumed || ambiguous.has(model),
        zeroCostUnpriced: true,
        reportedCost:
          !value || value.costBasis === "unknown" || value.costBasis === "managed" ? null : cost(value.costUSD),
      });
    }
    return;
  }
  const value = getRecord(params, "usage");
  if (session.provider === "antigravity" && !value)
    recordAntigravitySubagents(usage, agent.id, session.id, turnId, params);
  if (!value) return;
  const model = usage.turnModel(agent.id, session.id, turnId) ?? agent.model;
  if (session.provider === "antigravity") {
    if (isAgentModel(executionModel) && executionModel !== model)
      usage.reroute(agent.id, session.id, turnId, executionModel);
    const children = isDynamicRecord(params) && Array.isArray(params.subagentUsage) ? params.subagentUsage : [];
    usage.record({
      partial: children.some((entry) => isDynamicRecord(entry) && entry.incomplete === true),
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model: isAgentModel(executionModel) ? executionModel : model,
      counterId: `${session.id}:antigravity:${getString(params, "promptId") ?? turnId}`,
      baseline: false,
      tokens: {
        uncachedInput: count(value.inputTokens),
        cachedInput: count(value.cachedReadTokens),
        cacheCreation: count(value.cachedWriteTokens),
        output: count(value.outputTokens),
      },
    });
    recordAntigravitySubagents(usage, agent.id, session.id, turnId, params);
    return;
  }
  if (session.provider === "opencode") {
    const output = count(value.outputTokens);
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:opencode:${getString(params, "promptId") ?? turnId}`,
      costCounterId: `${session.id}:opencode:cost`,
      reportedCost: isDynamicRecord(params) && !accountUsageCoversModel("opencode", model) ? cost(params.cost) : null,
      baseline: false,
      tokens: {
        uncachedInput: count(value.inputTokens),
        ...acpCacheUsage(value),
        output: output === null ? null : output + (count(value.thoughtTokens ?? 0) ?? 0),
      },
    });
    return;
  }
  if (session.provider === "grok") {
    const ticks = cost(value.costUsdTicks);
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:grok:${getString(params, "promptId") ?? turnId}`,
      baseline: false,
      tokens: acpTokens({ ...value, cachedWriteTokens: value.cacheCreationTokens }),
      reportedCost: ticks === null ? null : ticks / GROK_USD_TICKS,
    });
    return;
  }
  if (session.provider === "acp" || session.provider === "mistral") {
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:${session.provider}:${getString(params, "promptId") ?? turnId}`,
      costCounterId: `${session.id}:grok`,
      baseline: false,
      tokens: acpTokens(value),
      reportedCost: isDynamicRecord(params) ? cost(params.cost) : null,
      zeroCostUnpriced: true,
    });
    return;
  }
  const sessionCost = session.provider === "pi" || isKeyOnlyProvider(session.provider);
  const reportedCost = sessionCost && isDynamicRecord(params) ? cost(params.cost) : null;
  usage.record({
    agentId: agent.id,
    sessionId: session.id,
    turnId,
    provider: session.provider,
    model,
    counterId: `${session.id}:grok`,
    baseline: session.createdAt < usage.collectionStartedAt(),
    tokens: acpTokens(value),
    reportedCost,
    zeroCostUnpriced: sessionCost,
  });
}

function recordAntigravitySubagents(
  usage: AgentUsage,
  agentId: string,
  sessionId: string,
  turnId: string,
  params: unknown,
): void {
  const entries = isDynamicRecord(params) && Array.isArray(params.subagentUsage) ? params.subagentUsage : [];
  if (entries.length === 0) return;
  const since = Date.parse(usage.antigravitySubagentUsageSince());
  for (const entry of entries) {
    const conversationId = getString(entry, "conversationId");
    const model = getString(entry, "model");
    const tokens = getRecord(entry, "tokens");
    if (!conversationId || conversationId === getString(params, "threadId") || !isAgentModel(model) || !tokens)
      continue;
    usage.record({
      agentId,
      sessionId,
      turnId,
      provider: "antigravity",
      model,
      child: true,
      counterId: `antigravity:subagent:${conversationId}:${model}`,
      baseline: !(isDynamicRecord(entry) && typeof entry.modifiedAt === "number" && entry.modifiedAt >= since),
      skipEmpty: true,
      tokens: {
        uncachedInput: count(tokens.uncachedInput),
        cachedInput: count(tokens.cachedInput),
        cacheCreation: count(tokens.cacheCreation),
        output: count(tokens.output),
      },
    });
  }
}

export function workflowUsageObserver(
  usage: AgentUsage,
  provider: ProviderSession["provider"],
  model: AgentSummary["model"],
): (notification: { method: string; params?: unknown }) => void {
  return sideSessionUsageObserver("workflow", usage, WORKFLOWS_USAGE_ID, provider, model);
}

export function sideSessionUsageObserver(
  kind:
    | "workflow"
    | "profile"
    | "channel-summary"
    | "side-question"
    | "memory-review"
    | "assistance-review"
    | "assistance-investigation"
    | "follow-up"
    | "finish-check"
    | "web-search"
    | "voice-relay"
    | "voice-summary"
    | "thread-title"
    | "meet-reply",
  usage: AgentUsage,
  agentId: string,
  provider: ProviderSession["provider"],
  model: AgentSummary["model"],
  sessionId = `${kind}:${randomUUID()}`,
): (notification: { method: string; params?: unknown }) => void {
  const session = { id: sessionId, provider, createdAt: new Date().toISOString() };
  const codex = new CodexUsage();
  let root: string | null = null;
  return ({ method, params }) => {
    try {
      if (provider === "codex") {
        const thread = getString(params, "threadId");
        if (method === "turn/started") root ??= thread;
        if (thread && root) {
          codex.observe(
            usage,
            method,
            params,
            thread === root ? { agentId, sessionId, turnId: getString(params, "turnId") ?? "" } : null,
          );
          if (thread !== root) return;
        }
      }
      collectProviderUsage(usage, { id: agentId, model }, session, method, params);
    } catch (error) {
      logger.warn("Could not save the usage of a side session.", { kind, provider, error });
    }
  };
}

function acpCacheUsage({ cachedReadTokens, cachedWriteTokens }: DynamicRecord) {
  return {
    cachedInput: count(cachedReadTokens ?? 0),
    cacheCreation: count(cachedWriteTokens ?? 0),
  };
}

function acpTokens(value: DynamicRecord): UsageTokens {
  const input = count(value.inputTokens);
  const { cachedInput: cached, cacheCreation: creation } = acpCacheUsage(value);
  return {
    uncachedInput:
      input !== null && cached !== null && creation !== null && input >= cached + creation
        ? input - cached - creation
        : null,
    cachedInput: cached,
    cacheCreation: creation,
    output: count(value.outputTokens),
  };
}

function claudeTurnTokens(value: DynamicRecord | null): UsageTokens {
  return {
    uncachedInput: count(value?.inputTokens ?? 0),
    cachedInput: count(value?.cacheReadInputTokens ?? 0),
    cacheCreation: count(value?.cacheCreationInputTokens ?? 0),
    output: count(value?.outputTokens ?? 0),
  };
}

function claudeRequestTokens(value: DynamicRecord): UsageTokens {
  return {
    uncachedInput: count(value.inputTokens),
    cachedInput: count(value.cacheReadInputTokens),
    cacheCreation: count(value.cacheCreationInputTokens),
    output: count(value.outputTokens),
  };
}
function earlier(total: UsageTokens, recent: UsageTokens): UsageTokens {
  const result = { ...total };
  for (const key of ["uncachedInput", "cachedInput", "cacheCreation", "output"] as const) {
    const all = total[key];
    const part = recent[key];
    result[key] = all === null || part === null ? null : Math.max(0, all - part);
  }
  return result;
}

function cost(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
