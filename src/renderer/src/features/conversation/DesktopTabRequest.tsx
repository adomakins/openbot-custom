import type { DesktopTabInput, DesktopTabStatus } from "@openbot/contracts/browser-extension";
import { Button, ConfirmDialog } from "@openbot/ui";
import { ComposerNotice } from "@openbot/ui/features/conversation/ComposerNotice";
import { ComposerStackCard } from "@openbot/ui/features/conversation/ComposerStackCard";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { computerUsePort } from "../computer-use/computer-use-port";

type Draft = Extract<DesktopTabInput, { action: "prepare" }>;
async function request(input: DesktopTabInput): Promise<DesktopTabStatus> {
  try {
    return await computerUsePort().computerUse.desktopTab(input);
  } catch {
    return { state: "failed" };
  }
}

export function createDesktopTabRequest(
  draft: () => Draft | null,
  owner: () => string | undefined,
  clear: (sent: Draft) => void,
) {
  const { t } = useText();
  const [state, setState] = createSignal<DesktopTabStatus>();
  let ticket: string | undefined;
  let current: Draft | null = null;
  let generation = 0;
  let timer: number | undefined;
  let sending = false;
  function stop() {
    generation++;
    window.clearTimeout(timer);
    if (ticket) void request({ action: "revoke", ticket });
    ticket = undefined;
    current = null;
    setState(undefined);
  }
  onSettled(() => () => stop());
  createEffect(owner, () => () => stop());
  const unchanged = () => {
    const next = draft();
    return (
      next && next.text === current?.text && next.threadId === current.threadId && next.agentId === current.agentId
    );
  };
  function poll(id: number) {
    timer = window.setTimeout(async () => {
      if (id !== generation || !ticket) return;
      const next = await request({ action: "status", ticket });
      if (id !== generation || sending) return;
      if (next.state === "idle" || next.state === "busy" || next.state === "failed") {
        const active = state()?.state === "active";
        stop();
        if (!active) setState({ state: "failed" });
        return;
      }
      if (next.state !== "pairing") setState(next);
      poll(id);
    }, 800);
  }
  async function open() {
    if (state() || current || sending) return;
    const input = draft();
    if (!input) {
      setState({ state: "failed" });
      return;
    }
    current = input;
    const id = ++generation;
    const prepared = await request(input);
    if (generation !== id || !unchanged()) {
      if (prepared.ticket) void request({ action: "revoke", ticket: prepared.ticket });
      if (generation === id) stop();
      return;
    }
    ticket = prepared.ticket;
    if (!ticket || !prepared.code) {
      setState({ state: "failed" });
      return;
    }
    setState(prepared);
    poll(id);
  }
  async function send() {
    if (!ticket || sending || state()?.state !== "ready") return;
    if (!unchanged()) {
      stop();
      setState({ state: "failed" });
      return;
    }
    const id = ++generation;
    sending = true;
    const sent = await request({ action: "send", ticket });
    sending = false;
    if (generation !== id) return;
    if (sent.state !== "sent") {
      stop();
      setState({ state: "failed" });
      return;
    }
    setState({ state: "active" });
    if (current) clear(current);
    poll(id);
  }
  const pending = () => state()?.state === "pairing";
  const active = () => state()?.state === "active";
  const description = () => (pending() ? t("composer.desktopTab.pair") : t("composer.desktopTab.ready"));
  const label = () => (state()?.state === "failed" ? t("common.close") : t("composer.send.message"));
  const preview = () => {
    const text = current?.text ?? "";
    return text.length > 160 ? `${text.slice(0, 157)}…` : text;
  };
  const dialogDescription = () => (state()?.state === "failed" ? t("composer.desktopTab.failed") : description());
  function Controls() {
    return (
      <>
        <ConfirmDialog
          open={Boolean(state()) && !active()}
          tone="default"
          initialFocus="cancel"
          title={t("composer.desktopTab.title")}
          description={dialogDescription()}
          onCancel={stop}
          onConfirm={() => (state()?.state === "failed" ? stop() : send())}
          confirmLabel={label()}
          pending={pending()}
          dismissWhilePending={pending()}
          pendingLabel={t("composer.desktopTab.wait")}
          hideCancel={state()?.state === "failed"}
        >
          <div role="status">
            <Show when={state()?.code} keyed>
              {(code) => <strong dir="ltr">{code}</strong>}
            </Show>
            <Show when={state()?.state === "ready"}>
              <span class="sr-only">{description()}</span>
              <p dir="auto" class="wrap-anywhere">
                {preview()}
              </p>
            </Show>
          </div>
        </ConfirmDialog>
        <ComposerStackCard when={active()}>
          {() => (
            <ComposerNotice
              tone="info"
              body={t("composer.desktopTab.active")}
              action={
                <Button variant="outline" size="sm" type="button" onClick={stop}>
                  {t("composer.desktopTab.stop")}
                </Button>
              }
            />
          )}
        </ComposerStackCard>
      </>
    );
  }
  return { Controls, open, active };
}
