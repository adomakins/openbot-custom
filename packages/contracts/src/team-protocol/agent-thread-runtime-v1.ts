import { adminRoute, empty, fields, identifier, list, nullable, type OptionalRouteCodec, string } from "./admin-wire";
import { agentTaskCodec, threadRuntimeCodec } from "./agent-tasks-v1";
import { AGENT_THREAD_FILES_LIMIT } from "./agent-thread-files-v1";

export const AGENT_THREAD_RUNTIME_CAPABILITY = "agent-thread-runtime-v1";
export const AGENT_THREAD_RUNTIME_ROUTES = {
  start: "/v1/agent-threads/start-with-runtime",
  set: "/v1/agent-threads/set-runtime",
} as const;

const start = fields(
  { agentId: identifier, text: string(100_000), runtime: threadRuntimeCodec },
  { attachmentDraftIds: list(identifier, AGENT_THREAD_FILES_LIMIT), clientMessageId: identifier },
);
const set = fields({ agentId: identifier, taskId: identifier, runtime: nullable(threadRuntimeCodec) });

export const AGENT_THREAD_RUNTIME_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [AGENT_THREAD_RUNTIME_ROUTES.start, adminRoute(start, agentTaskCodec)],
  [AGENT_THREAD_RUNTIME_ROUTES.set, adminRoute(set, empty)],
]);
