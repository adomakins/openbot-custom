import { isKnownAgentProvider } from "@openbot/contracts/agent-providers";
import {
  type AgentTask,
  providerDisplayName,
  type ThreadRuntime,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import { Button } from "@openbot/ui";
import { ProviderModelPicker, reasoningLabel } from "@openbot/ui/components/ProviderModelPicker";
import { findModelOption } from "@openbot/ui/components/provider-accounts";
import { useText } from "@openbot/ui/text";
import { type ComponentProps, Show } from "solid-js";
import type { ConversationProps } from "./conversation-types";

function choice(view: ConversationProps, task: AgentTask | null) {
  return task ? task.runtime : view.threads?.draftRuntime;
}

function editable(view: ConversationProps, task: AgentTask | null) {
  return !!view.threads?.setRuntime && (!task || (task.state === "idle" && !task.routineId && !task.liveMeeting));
}

export function threadModelPicker(
  view: ConversationProps,
  task: AgentTask | null,
  t: AppTranslate,
): ComponentProps<typeof ProviderModelPicker> | undefined {
  const agent = view.agent;
  if (!agent || !isKnownAgentProvider(agent.provider)) return undefined;
  const selected = choice(view, task) ?? {
    provider: agent.provider,
    model: agent.model,
    reasoningEffort: agent.reasoningEffort,
  };
  const change = view.threads?.setRuntime;
  const enabled = editable(view, task);
  return {
    ariaLabel: [
      task ? t("conversation.threads.current", { title: task.title }) : t("conversation.threads.new"),
      t("provider.picker.model"),
    ].join(" · "),
    provider: selected.provider,
    reasoningEffort: selected.reasoningEffort,
    value: selected.model,
    modelOptions: view.modelOptions,
    agentStatus: view.agentStatus,
    runtimeStatuses: view.providerRuntimeStatuses,
    customProviders: view.customProviders,
    customAgents: view.customAgents,
    workspaceOnly: workspaceAccessEnforced(agent),
    disabled: !enabled,
    onChange: (model, provider, _account, effort) => {
      if (!enabled) return;
      const option = view.modelOptions.find((item) => item.provider === provider && item.id === model);
      const reasoningEffort = effort ?? option?.defaultReasoningEffort ?? selected.reasoningEffort;
      change?.(task, { provider, model, reasoningEffort });
    },
    onReasoningEffortChange: (reasoningEffort) => {
      if (enabled) change?.(task, { ...selected, reasoningEffort });
    },
  };
}

export function ThreadRuntimeControls(props: { view: ConversationProps; task: AgentTask | null; side?: boolean }) {
  const { t } = useText();
  const requested = () => choice(props.view, props.task);
  const actual = () => props.task?.actualRuntime;
  const describe = ({ provider, model, reasoningEffort }: ThreadRuntime) => {
    const label = findModelOption(props.view.modelOptions, props.view.agentStatus?.providers, provider, model)?.name;
    return [providerDisplayName(provider), label || model, reasoningLabel(reasoningEffort, t)].join(" · ");
  };
  const fallback = () => {
    const saved = requested();
    const ran = actual();
    return (
      !!saved &&
      !!ran &&
      (saved.provider !== ran.provider || saved.model !== ran.model || saved.reasoningEffort !== ran.reasoningEffort)
    );
  };
  const status = () => {
    const ran = actual();
    const saved = requested();
    if (ran && fallback() && saved)
      return [describe(saved), t("workflow.builder.switched", { model: describe(ran) })].join(" · ");
    if (ran && saved) return describe(ran);
    if (saved) return describe(saved);
    const agent = props.view.agent;
    if (!agent || !isKnownAgentProvider(agent.provider)) return "";
    const inherited = { provider: agent.provider, model: agent.model, reasoningEffort: agent.reasoningEffort };
    if (
      ran &&
      (ran.provider !== agent.provider || ran.model !== agent.model || ran.reasoningEffort !== agent.reasoningEffort)
    )
      return describe(ran);
    return t("settings.agentDefaults.followDefault", { value: describe(inherited) });
  };
  return (
    <Show when={!props.task?.routineId && (props.view.threads?.setRuntime || actual() || requested())}>
      <div class="agent-thread-runtime no-drag">
        <Show when={props.side && threadModelPicker(props.view, props.task, t)}>
          {(picker) => <ProviderModelPicker {...picker()} />}
        </Show>
        <span role="status" data-fallback={fallback() ? "true" : undefined}>
          {status()}
        </span>
        <Show when={requested() && editable(props.view, props.task)}>
          <Button size="xs" variant="ghost" onClick={() => props.view.threads?.setRuntime?.(props.task, null)}>
            {t("provider.settings.modelsReset")}
          </Button>
        </Show>
      </div>
    </Show>
  );
}
