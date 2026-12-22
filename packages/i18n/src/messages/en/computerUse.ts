import { defineMessages } from "../../message";

export const messages = defineMessages("computerUse", {
  "computerUse.permission.screenRecording.title": "Screen Recording",
  "computerUse.permission.screenRecording.description": "Lets OpenBot see app windows.",
  "computerUse.permission.screenRecording.stillMissing":
    "If the switch is already on, remove OpenBot from Screen & System Audio Recording with − and add it again. Then restart OpenBot.",
  "computerUse.permission.screenRecording.pane": "Screen & System Audio Recording",
  "computerUse.permission.accessibility.title": "Accessibility",
  "computerUse.permission.accessibility.description": "Lets OpenBot click and type.",
  "computerUse.permission.accessibility.stillMissing":
    "If the switch is already on, remove OpenBot from Accessibility with − and add it again.",
  "computerUse.permission.accessibility.pane": "Accessibility",
  "computerUse.error.check": "OpenBot could not check Computer Use.",
  "computerUse.error.openSettings": "OpenBot could not open System Settings.",
  "computerUse.error.startDriver": "OpenBot could not start the Computer Use driver.",
  "computerUse.checkAgain": "Check again",
  "computerUse.checking": "Checking Computer Use",
  "computerUse.unavailable.title": "Computer Use isn’t available yet",
  "computerUse.permissions.title": "System permissions",
  "computerUse.permissions.description": "Permissions are managed by macOS.",
  "computerUse.sharedChrome.title": "Shared Chrome tabs in desktop chat",
  "computerUse.sharedChrome.description":
    "Selected agents can see titles and URLs for up to 50 tabs and control signed-in pages from your main chat and threads. Page data goes to the model. Access stays on until you turn it off. The browser profile switch is separate.",
  "computerUse.sharedChrome.ready":
    "Chrome connected. Ask in chat to use an open tab. Chrome still asks for site approvals.",
  "computerUse.sharedChrome.offline":
    "In the OpenBot Chrome extension, sign in to this server as its owner and turn on Share browser tabs. No pairing code is needed.",
  "computerUse.sharedChrome.multiple": "More than one Chrome session is sharing. Leave sharing on in just one session.",
  "computerUse.sharedChrome.owner": "Sign in as the local server owner to choose agents.",
  "computerUse.sharedChrome.private": "Access is blocked while others can view this agent’s chats.",
  "computerUse.browserProfileAccess.title": "Use signed-in browser profiles",
  "computerUse.browserProfileAccess.description":
    "All agents with Computer Use on this computer can use remote debugging to access your accounts in Chrome and other supported browsers. Changing this setting restarts Computer Use.",
  "computerUse.ready.title": "Computer Use is ready",
  "computerUse.ready.description":
    "OpenBot can see and interact with apps on this computer. This system asks for no extra permission.",
  "computerUse.limited.title": "Computer Use is limited on this desktop",
  "computerUse.openSettingsFailed.title": "Couldn’t open System Settings",
  "computerUse.restartRequired.title": "Restart needed",
  "computerUse.restartRequired.description":
    "macOS still blocks clicks and typing. If this comes back after a restart, remove OpenBot from Accessibility and add it again.",
  "computerUse.restartRequired.action": "Restart OpenBot",
  "computerUse.compact.title": "Enable Computer Use",
  "computerUse.compact.description": "Let OpenBot see and interact with apps on this computer.",
  "computerUse.granted": "Granted",
  "computerUse.opening": "Opening…",
  "computerUse.manage": "Manage",
  "computerUse.grant": "Grant",
  "computerUse.manageLabel": "Manage {permission}",
  "computerUse.grantLabel": "Grant {permission}",
  "computerUse.help.title": "Turn on {permission}",
  "computerUse.help.enabled": "{permission} is on",
  "computerUse.help.enableApp": "Turn on the switch next to {name}.",
  "computerUse.help.ifMissing": "If it’s missing, drag the app into the list.",
  "computerUse.help.select": "Press {shortcut} to select an area.",
  "computerUse.help.reopen": "If macOS asks, quit and reopen {name}.",
  "computerUse.help.dragLabel": "Drag {name} into System Settings, or press to show it in Finder",
  "computerUse.help.showInFinder": "Show in Finder",
  "computerUse.help.revealFailed": "The application could not be shown in Finder.",
  "computerUse.help.dragFailed": "The application could not be dragged.",
  "computerUse.highlight.working": "OpenBot is working in {title}",
});
