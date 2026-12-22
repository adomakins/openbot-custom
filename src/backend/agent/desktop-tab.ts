import { randomInt, randomUUID } from "node:crypto";
import {
  DESKTOP_TAB_PATH,
  DESKTOP_TAB_PORT,
  type DesktopTabStatus,
  parseDesktopTabFrame,
} from "@openbot/contracts/browser-extension";
import type { QueueDelivery, SendMessageInput } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  type ClientBrowserCommand,
  decodeClientBrowserAnswer,
  decodeClientBrowserCommand,
} from "@openbot/contracts/team-protocol/client-browser-v1";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { type WebSocket, WebSocketServer } from "ws";
import type { DynamicToolResult } from "../protocol";

const refused = (): DynamicToolResult => ({
  success: false,
  contentItems: [
    {
      type: "inputText",
      text: "This Chrome action is unavailable or access ended. Stop. Do not switch browsers or retry.",
    },
  ],
});

export type DesktopTabScope = { agentId: string; threadId: string; turnId: string; delivery: QueueDelivery };
type Request = {
  ticket: string;
  code: string;
  agentId: string;
  threadId: string;
  text: string;
  agentName: string;
  server: WebSocketServer;
  socket?: WebSocket;
  stage: "pairing" | "confirm" | "ready" | "active";
  expires: number;
  lease: number;
  timer: ReturnType<typeof setInterval>;
  deliveryId?: string;
  turnId?: string;
  input?: SendMessageInput;
  live?: () => boolean;
  pending?: {
    authorized: boolean;
    id: string;
    valid: () => boolean;
    finish: (result: DynamicToolResult) => void;
    deadline: number;
  };
  sequence: number;
  tabId: string;
};

export class DesktopTab {
  #current: Request | null = null;
  readonly #restricted = new Set<string>();
  restricted(id: string) {
    return this.#restricted.has(id);
  }
  constructor(readonly port = DESKTOP_TAB_PORT) {}
  status(ticket?: string): DesktopTabStatus {
    const r = this.#current;
    if (!r) return { state: "idle" };
    if (ticket !== r.ticket) return { state: "busy" };
    if (Date.now() >= Math.min(r.expires, r.lease)) {
      this.revoke(ticket);
      return { state: "idle" };
    }
    r.lease = Date.now() + 20_000;
    return { state: r.stage === "confirm" ? "pairing" : r.stage };
  }
  revoke(ticket?: string): void {
    const r = this.#current;
    if (!r || (ticket !== undefined && ticket !== r.ticket)) return;
    this.#current = null;
    clearInterval(r.timer);
    r.pending?.finish(refused());
    for (const client of r.server.clients) client.terminate();
    r.server.close();
  }
  prepare(agentId: string, threadId: string, text: string, agentName: string): Effect.Effect<DesktopTabStatus> {
    return Effect.callback<DesktopTabStatus>((resume) => {
      if (this.#current) {
        resume(Effect.succeed({ state: "busy" }));
        return;
      }
      const server = new WebSocketServer({
        host: "127.0.0.1",
        port: this.port,
        path: DESKTOP_TAB_PATH,
        maxPayload: 256_000,
        perMessageDeflate: false,
        verifyClient: ({ origin, req }: { origin: string; req: import("node:http").IncomingMessage }) =>
          /^chrome-extension:\/\/[a-p]{32}$/u.test(origin) &&
          req.headers.host === `127.0.0.1:${this.port}` &&
          req.url === DESKTOP_TAB_PATH,
      });
      const ticket = randomUUID();
      const stop = () => this.revoke(ticket);
      const r: Request = {
        server,
        ticket,
        agentId,
        threadId,
        text,
        agentName,
        code: String(randomInt(100_000_000_000, 1_000_000_000_000)),
        stage: "pairing",
        sequence: 0,
        tabId: `chrome:desktop:${randomUUID()}`,
        expires: Date.now() + 120_000,
        lease: Date.now() + 20_000,
        timer: setInterval(() => {
          try {
            if (
              Date.now() >= Math.min(r.expires, r.lease) ||
              (r.live && !r.live()) ||
              (r.pending && (Date.now() >= r.pending.deadline || !r.pending.valid()))
            )
              stop();
          } catch {
            stop();
          }
        }, 500),
      };
      this.#current = r;
      server.on("error", () => {
        stop();
        resume(Effect.succeed({ state: "failed" }));
      });
      server.once("listening", () => {
        if (this.#current !== r) {
          server.close();
          resume(Effect.succeed({ state: "failed" }));
          return;
        }
        resume(Effect.succeed({ state: "pairing", ticket, code: r.code }));
      });
      server.on("connection", (socket) => {
        socket.on("error", () => socket.terminate());
        if (this.#current !== r || r.socket) {
          socket.terminate();
          return;
        }
        r.socket = socket;
        socket.once("close", stop);
        socket.on("message", (bytes, binary) => {
          if (this.#current !== r) return;
          try {
            if (binary || Date.now() >= Math.min(r.expires, r.lease)) return stop();
            const data = parseDesktopTabFrame(bytes.toString());
            if (r.stage === "pairing") {
              if (data.pair !== r.code.slice(0, 6)) return stop();
              r.stage = "confirm";
              socket.send(JSON.stringify({ proof: r.code.slice(6), agent: redactText(r.agentName).slice(0, 120) }));
              r.code = "";
              return;
            }
            if (r.stage === "confirm" && data.approve === true) {
              r.stage = "ready";
              return;
            }
            const pending = r.pending;
            if (!pending || r.stage !== "active" || Date.now() >= pending.deadline || !pending.valid()) return stop();
            if (!pending.authorized) {
              if (data.check !== pending.id) return stop();
              pending.authorized = true;
              socket.send(JSON.stringify({ execute: pending.id }));
              return;
            }
            const answer = decodeClientBrowserAnswer(data);
            if (answer.id !== pending.id || !answer.ok || answer.result.image !== null || answer.result.tab !== null)
              return stop();
            delete r.pending;
            pending.finish({
              success: true,
              contentItems: [{ type: "inputText", text: redactText(answer.result.text) }],
            });
          } catch {
            stop();
          }
        });
      });
    });
  }

  consume(ticket: string, available: (agent: string, thread: string) => boolean): SendMessageInput | null {
    const r = this.#current;
    if (!r || r.ticket !== ticket || r.stage !== "ready") return null;
    if (Date.now() >= Math.min(r.expires, r.lease) || r.socket?.readyState !== 1 || !available(r.agentId, r.threadId)) {
      this.revoke(ticket);
      return null;
    }
    r.stage = "active";
    r.expires = Date.now() + 60_000;
    r.input = { agentId: r.agentId, text: r.text, clientMessageId: randomUUID() };
    return r.input;
  }
  sending(input: SendMessageInput, threadId: string | null): boolean {
    const r = this.#current;
    return Boolean(
      r &&
        r.input === input &&
        r.threadId === threadId &&
        r.socket?.readyState === 1 &&
        Date.now() < Math.min(r.expires, r.lease),
    );
  }
  started(agentId: string, threadId: string, turnId: string): void {
    const r = this.#current;
    if (r?.stage !== "active" || !r.deliveryId || r.agentId !== agentId || r.threadId !== threadId) return;
    if (Date.now() >= Math.min(r.expires, r.lease) || (r.turnId && r.turnId !== turnId)) {
      this.revoke();
      return;
    }
    if (!r.turnId) {
      r.turnId = turnId;
      r.expires = Date.now() + 15 * 60_000;
    }
  }
  bind(input: SendMessageInput, threadId: string | null, deliveryId: string, live: () => boolean): void {
    const r = this.#current;
    if (!r || r.input !== input) return;
    delete r.input;
    this.#restricted.add(deliveryId);
    for (const old of this.#restricted) {
      if (this.#restricted.size <= 512) break;
      this.#restricted.delete(old);
    }
    if (threadId !== r.threadId) {
      this.revoke();
      return;
    }
    r.live = live;
    r.deliveryId = deliveryId;
  }
  get hasRestrictions() {
    return this.#restricted.size > 0;
  }
  requested(id: string): boolean {
    return this.#current?.deliveryId === id;
  }
  cancel(deliveryId: string): void {
    if (this.requested(deliveryId)) this.revoke();
  }
  end(agentId: string, turnId: string, threadId?: string): void {
    const r = this.#current;
    if (
      r?.stage === "active" &&
      r.agentId === agentId &&
      (r.turnId === turnId || (!r.turnId && r.threadId === threadId))
    )
      this.revoke();
  }
  #valid(r: Request, scope: DesktopTabScope | null): boolean {
    if (
      this.#current !== r ||
      !scope ||
      r.stage !== "active" ||
      Date.now() >= Math.min(r.expires, r.lease) ||
      r.socket?.readyState !== 1 ||
      (r.live && !r.live())
    )
      return false;
    const { agentId, threadId, turnId, delivery } = scope;
    if (
      agentId !== r.agentId ||
      threadId !== r.threadId ||
      delivery.id !== r.deliveryId ||
      delivery.sender.kind !== "user" ||
      delivery.recipientAgentId !== agentId ||
      delivery.status !== "running" ||
      delivery.turnId !== turnId ||
      delivery.text !== r.text
    )
      return false;
    return turnId === r.turnId;
  }
  list(scope: DesktopTabScope | null): DynamicToolResult | null {
    const r = this.#current;
    if (!r || !this.#valid(r, scope)) return null;
    return {
      success: true,
      contentItems: [
        {
          type: "inputText",
          text: JSON.stringify({
            chromeTabs: [{ id: r.tabId, active: true }],
            note: "Only this tab is approved. Use snapshot, scroll or click a disclosure ref. Stop if unavailable.",
          }),
        },
      ],
    };
  }
  call(scope: () => DesktopTabScope | null, tool: string, args: unknown): Effect.Effect<DynamicToolResult> {
    return Effect.callback<DynamicToolResult>((resume) => {
      const r = this.#current;
      const finish = (result: DynamicToolResult) => resume(Effect.succeed(result));
      if (!r || !this.#valid(r, scope()) || r.pending || !isDynamicRecord(args) || args.tabId !== r.tabId) {
        finish(refused());
        return;
      }
      let command: ClientBrowserCommand;
      try {
        const target = args.target;
        if (tool === "snapshot") command = { kind: "snapshot", tabId: "selected" };
        else if (tool === "scroll" && args.target === undefined)
          command = decodeClientBrowserCommand({
            kind: "scroll",
            tabId: "selected",
            deltaX: args.deltaX ?? 0,
            deltaY: args.deltaY ?? 0,
          });
        else if (
          tool === "click" &&
          isDynamicRecord(target) &&
          target.kind === "ref" &&
          typeof target.ref === "string" &&
          /^d[0-9]+$/u.test(target.ref) &&
          !args.modifiers &&
          (args.button ?? "left") === "left" &&
          (args.clickCount ?? 1) === 1
        )
          command = { kind: "click", tabId: "selected", target: { ref: target.ref } };
        else {
          finish(refused());
          return;
        }
      } catch {
        finish(refused());
        return;
      }
      const id = String(++r.sequence);
      r.pending = {
        authorized: false,
        id,
        finish,
        deadline: Date.now() + 110_000,
        valid: () => this.#valid(r, scope()),
      };
      r.socket?.send(JSON.stringify({ id, command }), (error) => {
        if (error) this.revoke(r.ticket);
      });
      return Effect.sync(() => {
        if (r.pending?.id === id) this.revoke(r.ticket);
      });
    });
  }
}
