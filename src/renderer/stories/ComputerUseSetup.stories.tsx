import type { ComputerUseState, MacPermissionId } from "@openbot/contracts/ipc";
import { onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ComputerUseSetup } from "../src/features/computer-use/ComputerUseSetup";
import { createMockOpenBot } from "./mock-openbot";

function permissions(granted: readonly MacPermissionId[]): ComputerUseState["permissions"] {
  return (["screen-recording", "accessibility"] as const).map((id) => ({ id, granted: granted.includes(id) }));
}

const permissionsRequired: ComputerUseState = {
  browserProfileAccess: true,
  status: "permissions-required",
  permissions: permissions([]),
  message: null,
};

function MockedSetup(props: {
  state?: ComputerUseState;
  error?: Error;
  loading?: boolean;
  tabBusy?: boolean;
  sharing?: "ready" | "offline" | "multiple";
}) {
  const variant = () => (props.sharing ? "settings" : "compact");
  const previousApi = window.openbot;
  const mock = createMockOpenBot();
  mock.api.computerUse.getState = props.loading
    ? () => new Promise(() => undefined)
    : props.error
      ? async () => {
          throw props.error;
        }
      : async () => props.state ?? permissionsRequired;
  let enabled = true;
  mock.api.computerUse.sharedChrome = async (request) => {
    if (request.action === "set") enabled = request.enabled;
    return {
      memberId: "owner",
      connection: props.sharing ?? "offline",
      agents: [
        { id: "example", name: "Research assistant", enabled, available: true },
        { id: "team", name: "Team assistant", enabled: false, available: false },
      ],
    };
  };
  let busy = props.tabBusy;
  mock.api.computerUse.desktopTab = async ({ action }) => {
    if (action === "revoke") busy = false;
    return { state: busy ? "busy" : "idle" };
  };
  window.openbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    window.openbot = previousApi;
  });
  return (
    <main class="foundation-story foundation-interaction-stage">
      <ComputerUseSetup
        variant={variant()}
        canChangeBrowserProfileAccess={props.tabBusy === true || Boolean(props.sharing)}
      />
    </main>
  );
}

const meta = {
  title: "Settings/ComputerUseSetup",
  component: ComputerUseSetup,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof ComputerUseSetup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const PermissionsRequired: Story = {
  render: () => <MockedSetup />,
};

export const PartlyGranted: Story = {
  render: () => <MockedSetup state={{ ...permissionsRequired, permissions: permissions(["screen-recording"]) }} />,
};

export const Ready: Story = {
  render: () => (
    <MockedSetup
      state={{
        browserProfileAccess: true,
        status: "ready",
        permissions: permissions(["screen-recording", "accessibility"]),
        message: null,
      }}
    />
  ),
};

export const RestartRequired: Story = {
  render: () => (
    <MockedSetup
      state={{
        browserProfileAccess: true,
        status: "restart-required",
        permissions: permissions(["screen-recording", "accessibility"]),
        message: null,
      }}
    />
  ),
};

export const Loading: Story = {
  render: () => <MockedSetup loading />,
};

export const DriverMissing: Story = {
  render: () => (
    <MockedSetup
      state={{
        browserProfileAccess: true,
        status: "driver-missing",
        permissions: permissions([]),
        message: "This build of OpenBot carries no Computer Use driver.",
      }}
    />
  ),
};

export const ReadyWithoutPermissions: Story = {
  render: () => <MockedSetup state={{ browserProfileAccess: true, status: "ready", permissions: [], message: null }} />,
};

export const ReadyWithoutInput: Story = {
  render: () => (
    <MockedSetup
      state={{
        browserProfileAccess: true,
        status: "ready",
        permissions: [],
        message:
          "On this desktop, OpenBot cannot type or click in other apps. For tasks on websites, ask the agent to use the OpenBot browser.",
      }}
    />
  ),
};

export const SharedChrome: Story = {
  render: () => (
    <MockedSetup
      sharing="ready"
      state={{ browserProfileAccess: false, status: "ready", permissions: [], message: null }}
    />
  ),
};

export const MultipleChromeSessions: Story = {
  render: () => <MockedSetup sharing="multiple" />,
};

export const DesktopTabActive: Story = {
  render: () => (
    <MockedSetup tabBusy state={{ browserProfileAccess: false, status: "ready", permissions: [], message: null }} />
  ),
};

export const Failure: Story = {
  render: () => <MockedSetup error={new Error("OpenBot could not check Computer Use.")} />,
};
