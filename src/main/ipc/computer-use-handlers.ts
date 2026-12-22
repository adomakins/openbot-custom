import type {
  DesktopChromeInput,
  DesktopChromeState,
  DesktopTabInput,
  DesktopTabStatus,
} from "@openbot/contracts/browser-extension";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { ComputerUsePermissionHelpWindowController } from "../computer-use-permission-help-window";
import type { CuaDriverRuntime } from "../cua-driver-runtime";
import { MAC_PERMISSION_URLS } from "../mac-permission-urls";
import { parseSendMessage } from "./agent-inputs";
import { parseMacPermission } from "./app-inputs";
import { authorizedHandler, eventHandler, handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { isObject, requireString } from "./validation";

const logger = createOpenBotLogger("computer-use");

function parseSharedChrome(value: unknown): DesktopChromeInput {
  if (isObject(value)) {
    if (value.action === "read") return { action: "read" };
    if (value.action === "set" && typeof value.enabled === "boolean")
      return {
        action: "set",
        memberId: requireString(value.memberId, "memberId"),
        agentId: requireString(value.agentId, "agentId"),
        enabled: value.enabled,
      };
  }
  throw new Error("Invalid Chrome setting.");
}

function parseDesktopTab(value: unknown): DesktopTabInput {
  if (!isObject(value)) throw new Error("Invalid desktop tab request.");
  const { action } = value;
  if (action === "prepare") {
    const { agentId, text } = parseSendMessage({ agentId: value.agentId, text: value.text });
    return { action, agentId, text, threadId: requireString(value.threadId, "threadId") };
  }
  if (action === "send") return { action, ticket: requireString(value.ticket, "ticket") };
  if (action === "status" || action === "revoke")
    return value.ticket === undefined ? { action } : { action, ticket: requireString(value.ticket, "ticket") };
  throw new Error("Invalid desktop tab request.");
}

export interface ComputerUseIpcDependencies {
  sharedChrome: (input: DesktopChromeInput) => Promise<DesktopChromeState>;
  desktopTab: (input: DesktopTabInput) => Promise<DesktopTabStatus>;
  cuaDriver: Pick<CuaDriverRuntime, "state" | "setBrowserProfileAccess">;
  mainRendererIds: () => ReadonlySet<number>;
  hasScreenRecordingAccess: () => boolean;
  openExternal: (url: string) => Promise<void>;
  permissionHelp: Pick<
    ComputerUsePermissionHelpWindowController,
    "show" | "close" | "permissionApp" | "startDrag" | "reveal" | "rendererId" | "setGuideVisible"
  >;
}

export function computerUseIpcHandlers({
  sharedChrome,
  desktopTab,
  cuaDriver,
  mainRendererIds,
  hasScreenRecordingAccess,
  openExternal,
  permissionHelp,
}: ComputerUseIpcDependencies): Pick<IpcGroupHandlers, "computerUse"> {
  const state = () => runCauseEffect(cuaDriver.state());
  return {
    computerUse: {
      sharedChrome: authorizedHandler(
        (event) => {
          if (
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame ||
            !mainRendererIds().has(event.sender.id)
          )
            throw new Error("Expected the main window.");
        },
        parseSharedChrome,
        (_event, input) => sharedChrome(input),
      ),
      desktopTab: authorizedHandler(
        (event) => {
          if (
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame ||
            !mainRendererIds().has(event.sender.id)
          )
            throw new Error("Expected the main window.");
        },
        parseDesktopTab,
        (_event, input) => desktopTab(input),
      ),
      getState: handler(state),
      setBrowserProfileAccess: authorizedHandler(
        (event) => {
          if (
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame ||
            !mainRendererIds().has(event.sender.id)
          )
            throw new Error("Expected the main window.");
        },
        (value) => {
          if (typeof value !== "boolean") throw new Error("Expected browser profile access.");
          return value;
        },
        (_event, enabled) => runCauseEffect(cuaDriver.setBrowserProfileAccess(enabled)),
      ),
      hasScreenRecordingAccess: handler(hasScreenRecordingAccess),
      reopenPermissionPane: payloadHandler(parseMacPermission, (permission) =>
        openExternal(MAC_PERMISSION_URLS[permission]),
      ),
      openPermissionPane: payloadHandler(parseMacPermission, async (permission) => {
        await openExternal(MAC_PERMISSION_URLS[permission]);
        await runCauseEffect(permissionHelp.show(permission)).catch((cause) => {
          logger.warn("The Computer Use permission steps could not be shown.", { cause: toLogValue(cause) });
        });
        return state();
      }),
      setPermissionGuideVisible: authorizedHandler(
        (event) => {
          if (
            event.sender.id !== permissionHelp.rendererId ||
            !event.senderFrame ||
            event.senderFrame !== event.sender.mainFrame
          ) {
            throw new Error("Expected the permission help window.");
          }
        },
        (value) => {
          if (typeof value !== "boolean") throw new Error("Expected permission guide visibility.");
          return value;
        },
        (_event, visible) => permissionHelp.setGuideVisible(visible),
      ),
      closePermissionHelp: handler(async () => {
        permissionHelp.close();
      }),
      getPermissionApp: eventHandler((event) => runCauseEffect(permissionHelp.permissionApp(event.sender.id))),
      startPermissionAppDrag: eventHandler((event) => runCauseEffect(permissionHelp.startDrag(event.sender))),
      revealPermissionApp: eventHandler(async (event) => {
        permissionHelp.reveal(event.sender.id);
      }),
    },
  };
}
