# OpenBot Custom change catalog

Use the [roadmap](../openbot-custom.md) for planned work. This catalog describes changes already in the fork.

| Change | Scope | Last checked |
| --- | --- | --- |
| [01. Run both Mac apps together](01-mac-isolation.md) | App identity, storage, signing and updates | 2026-12-21 |
| [02. Hide the credits shortcut](02-credits-shortcut.md) | Desktop navigation | 2026-12-20 |
| [03. Update and recover the Mac app](03-mac-updater.md) | Local build, backup, replacement and recovery | 2026-12-21 |
| [04. Import Mac usage history](04-usage-import.md) | Repeatable import into Custom | 2026-12-20 |
| [05. Copy agents between servers](05-agent-transfer.md) | Agent history, workspace files, permissions and the schedule switch | 2026-12-20 |
| [06. Per-thread models](06-thread-harness.md) | Provider, model and effort for manual and agent-created threads | 2026-12-20 |
| [07. Provider usage](07-provider-usage.md) | Main turns, internal agents, other model calls and incomplete data | 2026-12-20 |
| [08. Active threads](08-active-threads.md) | Automatic previews, worker counts and local settings | 2026-12-21 |
| [09. Sidebar navigation](09-sidebar-navigation.md) | Main chat, resume rules and keyboard checks | 2026-12-21 |
| [10. One Chrome tab](10-chrome-tab.md) | Desktop draft, extension, approval and revocation | 2026-12-20 |

## Maintenance

Keep one Markdown file per change. Update it in place when the code changes. Use stable names so links survive a merge. Include the intended behavior, code example, source links, tests, known limits and what to compare with upstream. If upstream covers the need, record how to retire the local change and check behavior before removing it.

Before sharing a note, check that examples contain no personal data, machine identifiers, real account values or credentials. Keep profiles, snapshots and logs outside the repository.
