import { Button, Input } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, onSettled, Show } from "solid-js";
import { AskCard } from "./BrowserSharing";
import { connectDesktopTab, type TabPrompt } from "./desktop-tab-link";

export function DesktopTabPanel() {
  const { t } = useText();
  const [code, setCode] = createSignal("");
  const [prompt, setPrompt] = createSignal<TabPrompt>();
  const [linked, setLinked] = createSignal(false);
  let link: ReturnType<typeof connectDesktopTab> | undefined;
  onSettled(() => () => link?.stop());
  function connect() {
    if (link || !/^\d{12}$/u.test(code())) return;
    setLinked(true);
    setPrompt(undefined);
    try {
      link = connectDesktopTab(
        code(),
        (next) => {
          if (next.stage === "ended") {
            link = undefined;
            setLinked(false);
          }
          setPrompt(next);
        },
        (agent) => ({
          title: t("extension.browser.notification.title", { agent }),
          body: t("extension.browser.notification.body"),
        }),
      );
    } catch {
      setLinked(false);
      setPrompt({ stage: "ended" });
    }
    setCode("");
  }
  const confirm = () => {
    const p = prompt();
    return p?.stage === "confirm" ? p : undefined;
  };
  const ask = () => {
    const p = prompt();
    return p?.stage === "ask" ? p.ask : undefined;
  };
  return (
    <section class="ext-ask" data-kind="site" aria-live="polite">
      <h2 class="ext-ask-title">{t("composer.desktopTab.title")}</h2>
      <Show when={!linked()}>
        <Show when={prompt()?.stage === "ended"}>
          <p role="status">{t("composer.desktopTab.ended")}</p>
        </Show>
        <label for="desktop-tab-code">{t("composer.desktopTab.code")}</label>
        <Input
          id="desktop-tab-code"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          maxlength={12}
          value={code()}
          onValueChange={setCode}
        />
        <Button size="sm" disabled={!/^\d{12}$/u.test(code())} onClick={connect}>
          {t("composer.desktopTab.connect")}
        </Button>
      </Show>
      <Show when={linked()}>
        <Show when={confirm()} keyed>
          {(choice) => (
            <>
              <p class="ext-ask-title" dir="ltr">
                {choice.site}
              </p>
              <p class="ext-ask-action" dir="auto">
                {choice.title}
              </p>
              <p>{t("composer.desktopTab.approve", { agent: choice.agent })}</p>
            </>
          )}
        </Show>
        <Show when={prompt()?.stage === "active"}>
          <p>{t("composer.desktopTab.panel")}</p>
        </Show>
        <Show when={ask()} keyed>
          {(request) => (
            <AskCard onceOnly ask={request} onAnswer={(choice) => (choice === "once" ? link?.allow() : link?.stop())} />
          )}
        </Show>
        <div class="ext-ask-buttons">
          <Button variant="secondary" size="sm" onClick={() => link?.stop()}>
            {confirm() ? t("extension.browser.ask.deny") : t("composer.desktopTab.stop")}
          </Button>
          <Show when={confirm()}>
            <Button size="sm" onClick={() => link?.allow()}>
              {t("extension.browser.ask.allowOnce")}
            </Button>
          </Show>
        </div>
      </Show>
    </section>
  );
}
