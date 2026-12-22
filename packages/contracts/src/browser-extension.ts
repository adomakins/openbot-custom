export { parseJsonObject as parseDesktopTabFrame } from "./json-value";

export const CHROME_EXTENSION_URL = "https://chromewebstore.google.com/detail/openbot/eggdpikcggoicfcfdpdihfkinajchpfj";

export type DesktopChromeInput =
  | { action: "read" }
  | { action: "set"; memberId: string; agentId: string; enabled: boolean };
export type DesktopChromeState = {
  memberId: string;
  connection: "ready" | "offline" | "multiple";
  agents: Array<{ id: string; name: string; enabled: boolean; available: boolean }>;
} | null;

export const DESKTOP_TAB_PORT = 43967;
export const DESKTOP_TAB_PATH = "/openbot/one-tab/v1";
export const DESKTOP_TAB_STATES = ["idle", "busy", "pairing", "ready", "active", "sent", "failed"] as const;
export type DesktopTabState = (typeof DESKTOP_TAB_STATES)[number];
export type DesktopTabStatus = { state: DesktopTabState; ticket?: string; code?: string };
export type DesktopTabInput =
  | { action: "prepare"; agentId: string; threadId: string; text: string }
  | { action: "status" | "revoke"; ticket?: string }
  | { action: "send"; ticket: string };
