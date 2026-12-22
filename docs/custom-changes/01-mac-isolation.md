# 01. Run both Mac apps together

The official app and OpenBot Custom can run at the same time. Each has its own server, database, workspaces and provider runtime directory. The same account can select either server from an iPhone. Switching servers changes which data the client sees. It does not copy the data.

## How it works

[Custom packaging](../../electron-builder.custom.cjs) loads the upstream configuration and sets a separate product name and bundle identifier. For example, these fields must agree with the runtime checks.

```js
const productName = "OpenBot Custom";
const identity = {
  appId: "app.openbot.custom.desktop",
  productName,
  extraMetadata: { name: "openbot-custom", productName },
};
```

- [Startup](../../src/main/index.ts) sets the default Custom profile under `~/Library/Application Support/OpenBot Custom`. It preserves explicit child profile paths, skips the official update guard and leaves the official invitation handler alone.
- [Application services](../../src/main/application-services.ts) use `~/OpenBot Custom` for agent workspaces, shared files and local servers. The provider runtime uses the Custom profile. The computer control driver gets the Custom bundle identifier. The upstream updater stays disabled.
- [Default server recovery](../../src/main/local-servers/default-server.ts) uses the same workspace root when collecting files for recovery.
- The local [app](../../build/entitlements.custom.plist) and [helper](../../build/entitlements.custom.inherit.plist) signing files omit the upstream team identity. Ad hoc signing requires a library validation exception for this build. Review these permissions before distribution.

## Update notices

With both servers connected, a restart notice in Custom can refer to Official. Read the server name at the start of the notice. [WorkspaceShell](../../src/renderer/src/WorkspaceShell.tsx) observes the other servers on the account. The [restart notice](../../src/renderer/src/features/updates/host-restart-toast.ts) displays the server name and the requested version. A separate Claude Code update applies to the provider tool.

For a local check, compare the latest phase in each profile's `logs/update/update.log`. On 2026-12-21, Official showed `ready` and Custom showed `unsupported`. The installed Custom app had no `app-update.yml`. Only the [Custom update process](03-mac-updater.md) should replace that app.

## Verification and update conflicts

On 2026-12-20 both apps ran together. The operator saw both servers and reported successful messaging over cellular. The Custom server retained its identity after replacement. The operator reported that macOS recording and control permissions still appeared enabled. No recording or control session was performed to test them.

After merging upstream, compare [packaging defaults](../../electron-builder.yml), profile selection, workspace paths, protocol registration, runtime downloads and update feeds. Review any new hard-coded paths. Keep the product name stable. Recheck both server identities and test the phone after an update. Do not use the upstream packaging command to update Custom.

Local signing is suitable for testing. Each build can have a different code signature and trigger [Keychain prompts](https://www.electronjs.org/docs/latest/api/safe-storage). A consistent signing identity remains a follow-up. This build has no Developer ID signature or Apple notarization.
