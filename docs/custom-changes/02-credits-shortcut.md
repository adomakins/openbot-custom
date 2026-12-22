# 02. Hide the credits shortcut

OpenBot Custom hides the star and credit balance below the usage meters in the far-left desktop bar. Usage meters, credit settings, server menus, pricing and payment logic stay in place. The change applies to the Custom desktop client whichever server is selected.

## How it works

[WorkspacePageRail](../../src/renderer/src/features/window/WorkspacePageRail.tsx) decides whether to supply an action to the shared rail. It waits for the host identity from [getAppInfo](../../src/main/ipc/app-handlers.ts).

```ts
const showCreditsShortcut = () => {
  const info = platform.appInfo();
  return info !== null && info.name !== "OpenBot Custom" && windowPage.creditsAvailable();
};
```

When this returns false, `creditsRailAction()` returns `undefined`. The shared [PageRail](../../packages/ui/src/features/window/PageRail.tsx) omits the shortcut and its visibility menu entry. [Credit agent controls](../../src/renderer/src/features/servers/credit-agents-rail.ts) use the same condition to skip reads for the hidden control. The [Settings dialog](../../src/renderer/src/features/settings/SettingsModal.tsx) still uses its own credits components.

## Verification

On 2026-12-20 the renderer type check and focused lint passed. No related Vitest cases were found. A check of the packaged action covered startup without app metadata and both credit availability states for Custom and the standard name. The operator confirmed the shortcut disappeared after replacement. Settings remained unchanged in source. Its interactive behavior was not retested.

For a visual check, run the packaged Custom app with a balance. Check the far-left bar, the provider usage meters and credit access in Settings. Switch servers and repeat. Compare with the official app.

## Reconcile with upstream

Review the `onCredits` condition and context menu in the shared component. The existing `railHidden` preference already supports manually hiding credits. For an upstream proposal, consider a default preference that users can override. For the fork, keep the guaranteed omission until that behavior is no longer wanted. To remove this change, restore both visibility checks to `windowPage.creditsAvailable()` and remove the local predicate.
