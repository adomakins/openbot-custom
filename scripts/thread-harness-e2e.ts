import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AGENT_PROVIDERS,
  AGENT_REASONING_EFFORTS,
  type AgentProviderId,
  defaultProviderModel,
  type ThreadRuntime,
} from "@openbot/contracts/ipc";
import { AGENT_TASKS_CODECS, AGENT_TASKS_ROUTES } from "@openbot/contracts/team-protocol/agent-tasks-v1";
import {
  AGENT_THREAD_RUNTIME_CAPABILITY,
  AGENT_THREAD_RUNTIME_CODECS,
  AGENT_THREAD_RUNTIME_ROUTES,
} from "@openbot/contracts/team-protocol/agent-thread-runtime-v1";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import {
  type AppServerNotification,
  type AppServerRequest,
  getString,
  type RequestId,
  type ResponseDecoder,
} from "../src/backend/protocol";
import { providerSync, requiredString } from "../src/backend/provider-client-effects";

const out = resolve(import.meta.dirname, "../.openbot-build/thread-harness-e2e");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(out, "home-"));
process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
process.env.OPENBOT_CODEX_PATH = join(home, "codex");
process.env.OPENBOT_CLAUDE_PATH = join(home, "claude");
writeFileSync(process.env.OPENBOT_CODEX_PATH, "#!/bin/sh\necho codex-cli 0.160.1\n", { mode: 0o755 });
writeFileSync(process.env.OPENBOT_CLAUDE_PATH, "#!/bin/sh\necho 2.1.302 Claude Code\n", { mode: 0o755 });
const { agentTaskWire } = await import("../src/main/team-api/route-agent-tasks");
const { parseStartAgentTask } = await import("../src/main/ipc/agent-inputs");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const model = defaultProviderModel("claude");
const other = "gpt-6-luna";
const turns: Array<{ provider: AgentProviderId; threadId: string; turnId: string; model: string; effort: string }> = [];
let holdTurns = true;
const held = new Map<string, () => void>();
const tools = new Map<RequestId, () => void>();
const responses: unknown[] = [];

class Fake extends EventEmitter<ClientEvents> implements AgentClient {
  running = false;
  constructor(readonly provider: AgentProviderId) {
    super();
  }
  start() {
    this.running = true;
  }
  stop() {
    return Effect.sync(() => {
      this.running = false;
    });
  }
  notify() {}
  respond(id: RequestId, result: unknown) {
    responses.push(result);
    tools.get(id)?.();
    tools.delete(id);
  }
  respondError(id: RequestId) {
    this.respond(id, null);
  }
  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    return providerSync(() => {
      switch (method) {
        case "account/read":
          return decoder({
            account: { type: this.provider === "codex" ? "chatgpt" : "claude", email: "fake@example.com" },
          });
        case "account/rateLimits/read":
          return decoder({ rateLimits: null, rateLimitsByLimitId: null });
        case "model/list":
          return decoder({ data: [{ model: this.provider === "codex" ? other : model, displayName: this.provider }] });
        case "plugin/list":
          return decoder({ marketplaces: [] });
        case "config/read":
          return decoder({ config: { mcp_servers: {} }, layers: [] });
        case "thread/start":
          return decoder({ thread: { id: randomUUID(), turns: [] } });
        case "thread/read":
        case "thread/resume":
          return decoder({ thread: { id: requiredString(params, "threadId"), turns: [] } });
        case "thread/items/list":
        case "thread/turns/list":
          return decoder({ data: [], nextCursor: null });
        case "turn/start": {
          const threadId = requiredString(params, "threadId");
          const turnId = randomUUID();
          const text = JSON.stringify(params);
          turns.push({
            provider: this.provider,
            threadId,
            turnId,
            model: getString(params, "model") ?? "",
            effort: getString(params, "effort") ?? "",
          });
          const turn = { id: turnId, status: "inProgress", items: [] };
          const finish = () => {
            this.emit("notification", {
              method: "item/completed",
              params: {
                threadId,
                turnId,
                item: { type: "agentMessage", id: randomUUID(), text: "Done.", phase: "final_answer" },
              },
            });
            this.emit("notification", {
              method: "turn/completed",
              params: { threadId, turn: { id: turnId, status: "completed" } },
            });
          };
          this.emit("notification", { method: "turn/started", params: { threadId, turn } });
          if (text.includes("SIMULATE-REROUTE"))
            this.emit("notification", {
              method: "model/rerouted",
              params: { threadId, turnId, toModel: "replacement-model" },
            });
          if (text.includes("CREATE-SUBTASK")) {
            tools.set(turnId, finish);
            setTimeout(
              () =>
                this.emit("request", {
                  method: "item/tool/call",
                  id: turnId,
                  params: {
                    turnId,
                    threadId,
                    callId: turnId,
                    namespace: "openbot",
                    tool: "start_task",
                    arguments: { title: "Named model", brief: "Small task", model },
                  },
                }),
              20,
            );
          } else if (holdTurns && text.includes("HOLD-BOTH") && !text.includes("title for")) held.set(threadId, finish);
          else setTimeout(finish, 20);
          return decoder({ turn });
        }
        default:
          return decoder({});
      }
    });
  }
}

function open(claude = true) {
  const database = new OpenBotDatabase(join(home, "data"));
  const store = new AgentStore(database.userDataPath, home, database);
  const mailbox = new MailboxStore(database.userDataPath, store.sharedRoot, database);
  const service = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    timezone: () => "UTC",
    offProviders: AGENT_PROVIDERS.filter((p) => p !== "codex" && (!claude || p !== "claude")),
    clientFactory: (p) => new Fake(p),
  });
  return { service, database, store };
}
let app = open();
let agentId = "";
const find = (id: string) => app.service.listTasks(agentId).tasks.find((task) => task.id === id);
const done = async (id: string) => {
  const task = await waitFor("task completion", () => {
    const t = find(id);
    return t?.state === "idle" && t.outcome && t;
  });
  assert.equal(task.outcome, "completed", task.error ?? "");
  return task;
};
async function close() {
  await runCauseEffect(app.service.stop());
  app.database.close();
}
async function restart(claude = true) {
  await close();
  app = open(claude);
  await runCauseEffect(app.service.initialize());
}
async function follow(taskId: string, text = "Follow up") {
  const before = turns.length;
  await runCauseEffect(app.service.sendMessage({ agentId, taskId, text }));
  await waitFor("new turn", () => turns.length > before);
  return done(taskId);
}

try {
  const { service, store, database } = app;
  await runCauseEffect(service.initialize());
  const agent = await runCauseEffect(
    service.createAgent({
      name: "Test",
      description: "Test",
      avatarSeed: "test",
      avatarHue: null,
      provider: "codex",
      model: other,
      initialMessage: "Hello",
    }),
  );
  agentId = agent.id;
  await waitFor(
    "agent",
    () => turns.length && service.listQueue(agentId).deliveries.every((d) => d.status === "completed"),
  );
  const option = service.listModels().find((m) => m.provider === "claude" && m.id === model);
  assert.ok(option, JSON.stringify(service.listModels().map((m) => m.id)));
  const runtime: ThreadRuntime = { provider: "claude", model, reasoningEffort: option.defaultReasoningEffort };
  const input = { agentId, text: "HOLD-BOTH", runtime };
  const unsupported = AGENT_REASONING_EFFORTS.find(
    (effort) => effort !== option.defaultReasoningEffort && !option.supportedReasoningEfforts.includes(effort),
  );
  assert.ok(unsupported);
  await assert.rejects(
    runCauseEffect(service.startTask({ ...input, runtime: { ...runtime, reasoningEffort: unsupported } })),
  );
  const legacy = AGENT_TASKS_CODECS.get(AGENT_TASKS_ROUTES.start);
  const modern = AGENT_THREAD_RUNTIME_CODECS.get(AGENT_THREAD_RUNTIME_ROUTES.start);
  assert.ok(legacy && modern);
  assert.throws(() => legacy.request(input));
  assert.throws(() => parseStartAgentTask({ ...input, runtime: { ...runtime, providerAccountId: "invalid" } }));
  await assert.rejects(
    runCauseEffect(service.startTask({ ...input, runtime: { ...runtime, model: "missing-model" } })),
  );
  assert.equal(service.listTasks(agentId).tasks.length, 0);
  const first = await runCauseEffect(service.startTask(parseStartAgentTask(modern.request(input))));
  const second = await runCauseEffect(
    service.startTask(parseStartAgentTask(legacy.request({ agentId, text: input.text }))),
  );
  await waitFor("both providers", () => find(first.id)?.activeTurnId && find(second.id)?.activeTurnId);
  assert.throws(() => service.setTaskRuntime({ agentId, taskId: first.id, runtime: null }));
  holdTurns = false;
  for (const finish of held.values()) finish();
  held.clear();
  const a = await done(first.id);
  const b = await done(second.id);
  assert.deepEqual(a.actualRuntime, runtime);
  assert.equal(b.actualRuntime?.provider, "codex");
  assert.equal(store.get(agentId)?.provider, "codex");
  assert.equal(store.get(agentId)?.model, other);
  const session = database.activeProviderSession(a.threadId, "claude");
  assert.ok(session);
  const turn = turns.find((t) => t.threadId === session.externalSessionId);
  assert.equal(turn?.effort, runtime.reasoningEffort);
  assert.equal(turn?.model, model);
  assert.ok(turn);
  assert.equal(database.usage.turnModel(agentId, session.id, turn.turnId), model);
  assert.notEqual(session.externalSessionId, database.activeProviderSession(b.threadId, "codex")?.externalSessionId);
  assert.equal(agentTaskWire(a, new Set()).runtime, undefined);
  assert.equal(agentTaskWire(a, new Set()).actualRuntime, undefined);
  assert.deepEqual(agentTaskWire(a, new Set([AGENT_THREAD_RUNTIME_CAPABILITY])).runtime, runtime);
  const wire = modern.response(200, a);
  assert.ok(wire && typeof wire === "object" && "runtime" in wire && "actualRuntime" in wire);
  assert.deepEqual(wire.runtime, runtime);
  assert.deepEqual(wire.actualRuntime, runtime);
  await runCauseEffect(service.sendMessage({ agentId, text: "CREATE-SUBTASK" }));
  await waitFor("tool", () => responses.length);
  const named = service.listTasks(agentId).tasks.find((t) => t.origin === "agent");
  assert.ok(named, JSON.stringify(responses));
  assert.deepEqual((await done(named.id)).actualRuntime, runtime);
  await restart();
  assert.deepEqual(find(a.id)?.runtime, runtime);
  assert.deepEqual((await follow(a.id)).actualRuntime, runtime);
  assert.equal(app.database.activeProviderSession(a.threadId, "claude")?.externalSessionId, session.externalSessionId);
  assert.equal(find(b.id)?.runtime, undefined);
  const legacySend = AGENT_TASKS_CODECS.get(AGENT_TASKS_ROUTES.send);
  assert.deepEqual(legacySend?.request({ agentId, taskId: a.id, text: "Follow up" }), {
    agentId,
    taskId: a.id,
    text: "Follow up",
  });
  await restart(false);
  const fallback = await follow(a.id);
  assert.deepEqual(fallback.runtime, runtime);
  const history = app.service.readTask(agentId, a.id).messages;
  assert.ok(history.some((item) => item.author === "system" && item.text.includes(model) && item.text.includes(other)));
  assert.ok(history.some((item) => item.author === "user" && item.text.includes("HOLD-BOTH")));
  assert.equal(fallback.actualRuntime?.provider, "codex");
  await restart();
  assert.deepEqual((await follow(a.id)).actualRuntime, runtime);
  const set = AGENT_THREAD_RUNTIME_CODECS.get(AGENT_THREAD_RUNTIME_ROUTES.set);
  const reset = { agentId, taskId: a.id, runtime: null };
  assert.deepEqual(set?.request(reset), reset);
  app.service.setTaskRuntime(reset);
  assert.equal((await follow(a.id)).actualRuntime?.provider, "codex");
  app.service.setTaskRuntime({ agentId, taskId: b.id, runtime });
  assert.deepEqual((await follow(b.id)).actualRuntime, runtime);
  const rerouted = await follow(b.id, "SIMULATE-REROUTE");
  assert.equal(rerouted.actualRuntime?.model, "replacement-model");
  assert.equal(rerouted.runtime?.model, model);
  const ran = turns.at(-1);
  const active = app.database.activeProviderSession(b.threadId, "claude");
  assert.ok(ran && active);
  assert.equal(app.database.usage.turnModel(agentId, active.id, ran.turnId), "replacement-model");
  assert.equal(app.store.get(agentId)?.provider, "codex");
  assert.equal(app.store.get(agentId)?.workspacePath, agent.workspacePath);
  assert.equal(app.store.get(agentId)?.model, agent.model);
  writeFileSync(join(out, "result.json"), JSON.stringify({ passed: true, turns: turns.length }));
} finally {
  await close();
}
