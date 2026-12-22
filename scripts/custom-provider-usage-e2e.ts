import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { analyticsTokens, decodeHostAnalytics, WORKFLOWS_USAGE_ID } from "@openbot/contracts/ipc";
import { CodexUsage } from "../src/backend/agent/codex-usage";
import {
  collectProviderUsage,
  sideSessionUsageObserver,
  workflowUsageObserver,
} from "../src/backend/agent/usage-collection";
import { estimateUsageCost } from "../src/backend/agent/usage-pricing";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";

const out = resolve(import.meta.dirname, "../.openbot-build/custom-provider-usage-e2e");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(out, "fixture-"));
const today = new Date().toISOString().slice(0, 10);
const range = { startDate: today, endDate: today, timeZone: "UTC" };
let db = new OpenBotDatabase(root);
const report = (agentId?: string) => decodeHostAnalytics(db.usage.readHost({ ...range, agentId }));
const start = (threadId: string, turn: string, model: string) => ({
  method: "turn/started",
  params: { threadId, turn: { id: turn }, requestedModel: model },
});
const update = (threadId: string, turnId: string, n: number) => {
  const part = (scale: number) => ({
    inputTokens: 100 * scale,
    cachedInputTokens: 20 * scale,
    cacheWriteInputTokens: 10 * scale,
    outputTokens: 5 * scale,
  });
  return {
    method: "thread/tokenUsage/updated",
    params: { threadId, turnId, tokenUsage: { total: part(n), last: part(1) } },
  };
};
const spawn = (threadId: string, turnId: string, child: string, model?: string) => ({
  method: "item/completed",
  params: {
    threadId,
    turnId,
    item: { type: "collabAgentToolCall", tool: "spawnAgent", receiverThreadIds: [child], model },
  },
});
const a = { agentId: "alpha", sessionId: "chat", turnId: "parent" };
const b = { agentId: "beta", sessionId: "thread", turnId: "parent" };
const astra = "gpt-6.3-astra";
const sol = "gpt-6.2-sol";
const luna = "gpt-6-luna";
function replay() {
  const router = new CodexUsage();
  const send = (event: { method: string; params: unknown }, owner: typeof a | null = null) =>
    router.observe(db.usage, event.method, event.params, owner);
  for (const owner of [a, b]) db.usage.startTurn(owner.agentId, owner.sessionId, owner.turnId, "codex", astra);
  send(update("nested", "n", 1));
  send({
    method: "item/started",
    params: {
      threadId: "worker",
      turnId: "w",
      item: { type: "subAgentActivity", kind: "started", agentThreadId: "nested", model: luna },
    },
  });
  send(update("worker", "w", 1));
  send(spawn("two", "parent", "missing", astra), b);
  send(spawn("two", "parent", "other", astra), b);
  send(spawn("one", "parent", "worker", sol), a);
  send(update("other", "o", 1));
  send(update("worker", "w", 1));
  send({ method: "model/rerouted", params: { threadId: "worker", turnId: "w", toModel: astra } });
  send(update("worker", "w", 2));
  send(update("worker", "w", 1));
  send(spawn("one", "parent", "unknown"), a);
  send(update("unknown", "u", 1));
  send(update("unowned", "u", 3));
  const parent = update("one", "parent", 1);
  collectProviderUsage(
    db.usage,
    { id: a.agentId, model: astra },
    { id: a.sessionId, provider: "codex", createdAt: today },
    parent.method,
    parent.params,
  );
}
const claude = "claude-sonnet-4-6";
const haiku = "claude-haiku-4-5";
const counts = (n: number) => ({
  inputTokens: 10 * n,
  cacheReadInputTokens: 20 * n,
  cacheCreationInputTokens: 30 * n,
  outputTokens: 40 * n,
});
function result(turnId: string, total: number | null, recent: number) {
  const observe = sideSessionUsageObserver("side-question", db.usage, "gamma", "claude", claude, "stable");
  observe(start("c", turnId, claude));
  const params = {
    threadId: "c",
    turnId,
    counterId: "process",
    resultId: turnId,
    modelUsage:
      total === null ? {} : { [`${claude}[1m]`]: { ...counts(total), costUSD: total / 10 }, [haiku]: counts(1) },
    turnModelUsage: { [claude]: counts(recent) },
  };
  observe({ method: "openbot/usage", params });
  observe({ method: "openbot/usage", params });
}
try {
  await runCauseEffect(db.initialize());
  replay();
  assert.equal(report("alpha").totals.processedTokens, 525);
  assert.equal(report("beta").totals.processedTokens, 105);
  assert.equal(report("beta").totals.missingUsageTurns, 1);
  assert.equal(report("beta").totals.incompleteRecords, 1);
  assert.equal(report("alpha").totals.incompleteRecords, 0);
  const models = report("alpha").models;
  assert.equal(models.find((row) => row.model === astra)?.processedTokens, 210);
  assert.equal(
    models.find((row) => row.model === sol)?.estimatedCostUsd,
    (70 * 2 + 20 * 0.1 + 10 * 2.5 + 5 * 10) / 1e6,
  );
  assert.equal(models.find((row) => row.model === luna)?.processedTokens, 105);
  assert.equal(report("alpha").totals.unpricedRecords, 1);
  result("first", 1, 1);
  result("lag", 1, 2);
  result("missing", null, 1);
  db.close();
  db = new OpenBotDatabase(root);
  await runCauseEffect(db.initialize());
  replay();
  result("lag", 1, 2);
  result("catchup", 5, 1);
  const measured = report("gamma");
  assert.equal(measured.totals.processedTokens, 600);
  assert.equal(measured.totals.cachedInput, 120);
  assert.equal(measured.totals.cacheCreation, 180);
  assert.equal(measured.totals.uncachedInput, 60);
  assert.equal(measured.totals.output, 240);
  assert.equal(measured.totals.incompleteRecords, 2);
  assert.ok(measured.models.every((row) => row.missingUsageTurns === 0));
  assert.equal(measured.models.find((row) => row.model === haiku)?.processedTokens, 100);
  assert.equal(report("alpha").totals.processedTokens, 525);
  const workflow = workflowUsageObserver(db.usage, "codex", luna);
  workflow(start("wf", "flow", sol));
  workflow(update("wf", "flow", 1));
  workflow(spawn("wf", "flow", "sub", luna));
  workflow(update("sub", "work", 1));
  assert.equal(report(WORKFLOWS_USAGE_ID).totals.processedTokens, 210);
  const observe = sideSessionUsageObserver("profile", db.usage, "delta", "antigravity", "gemini-4-neon");
  observe(start("gem", "turn", "gemini-4-neon"));
  const entry = {
    conversationId: "cx",
    model: "gemini-4-carbon",
    modifiedAt: Date.now() + 1,
    tokens: { uncachedInput: 10, cachedInput: 20, cacheCreation: 0, output: 30 },
  };
  observe({
    method: "openbot/usage",
    params: { threadId: "gem", turnId: "turn", subagentUsage: [entry, entry, { ...entry, conversationId: "gem" }] },
  });
  assert.equal(report("delta").totals.missingUsageTurns, 1);
  assert.equal(report("delta").totals.processedTokens, 60);
  const all = report();
  assert.equal(all.totals.processedTokens, 1500);
  assert.equal(all.totals.cachedInput, 300);
  assert.equal(analyticsTokens(all.totals), 1200);
  assert.equal(all.totals.turns, 8);
  assert.equal(all.totals.missingUsageTurns, 2);
  for (const group of [all.daily, all.models, all.agents, all.providerDaily]) {
    assert.equal(
      group.reduce((sum, row) => sum + row.processedTokens, 0),
      1500,
    );
    assert.ok(
      Math.abs(group.reduce((sum, row) => sum + (row.estimatedCostUsd ?? 0), 0) - (all.totals.estimatedCostUsd ?? 0)) <
        1e-10,
    );
  }
  const maintenance = "OpenBot Custom (maintenance)";
  const stamp = new Date().toISOString();
  db.connection
    .prepare("INSERT INTO agent_usage_records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(
      maintenance,
      "imported",
      "legacy",
      "legacy",
      "codex",
      astra,
      stamp,
      JSON.stringify(entry.tokens),
      0.123,
      "legacy",
      stamp,
    );
  const combined = report();
  assert.equal(combined.totals.processedTokens, 1560);
  assert.equal(combined.agents.find((row) => row.agentId === maintenance)?.estimatedCostUsd, 0.123);
  assert.equal(report("alpha").totals.processedTokens, 525);
  const retry = sideSessionUsageObserver("profile", db.usage, "retry", "antigravity", "gemini-4-neon");
  retry(start("r", "r", "gemini-4-neon"));
  for (const promptId of ["first", "first", "second"])
    retry({
      method: "openbot/usage",
      params: {
        threadId: "r",
        turnId: "r",
        promptId,
        model: "gemini-4-carbon",
        usage: { inputTokens: 10, outputTokens: 5 },
      },
    });
  assert.equal(report("retry").totals.processedTokens, 30);
  assert.equal(report("retry").totals.incompleteRecords, 2);
  assert.equal(report("retry").totals.unpricedRecords, 2);
  assert.ok(report("retry").models.every((row) => row.missingUsageTurns === 0));
  retry({
    method: "openbot/usage",
    params: {
      threadId: "r",
      turnId: "r",
      promptId: "third",
      usage: { inputTokens: 10, outputTokens: 5, cachedReadTokens: 2, cachedWriteTokens: 0 },
      subagentUsage: [{ incomplete: true }],
    },
  });
  assert.equal(report("retry").totals.incompleteRecords, 3);
  assert.equal(report("retry").totals.unpricedRecords, 2);
  const long = { uncachedInput: 300000, cachedInput: 0, cacheCreation: 0, output: 100 };
  assert.equal(estimateUsageCost("codex", sol, long, null, [long]).cost, 1.2015);
  assert.equal(estimateUsageCost("codex", sol, { ...long, output: 120 }, null, [long]).cost, null);
  const mixed = sideSessionUsageObserver("memory-review", db.usage, "mixed", "claude", claude);
  mixed(start("mixed", "first", claude));
  mixed({
    method: "openbot/usage",
    params: {
      turnId: "first",
      counterId: "mixed",
      modelUsage: { [claude]: { ...counts(1), costUSD: 999, costBasis: "unknown" }, [haiku]: counts(1) },
      turnModelUsage: { [`${claude}[1m]`]: counts(1), [haiku]: { ...counts(1), child: true } },
    },
  });
  assert.equal(report("mixed").totals.processedTokens, 200);
  assert.equal(
    report("mixed").models.find((row) => row.model === claude)?.estimatedCostUsd,
    (30 + 6 + 180 + 600) / 1e6,
  );
  writeFileSync(join(out, "report.json"), JSON.stringify(all, null, 2));
} finally {
  db.close();
}
