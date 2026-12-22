# 07. Provider usage

The [Usage report](../../packages/ui/src/features/usage/AgentUsageReport.tsx) groups measured token counts by owner and by provider and model. It shows uncached input, cache reads, cache writes and output. **Processed tokens** include cache reads. The default token view excludes them. Cost is an API estimate in USD. It cannot show a subscription charge or a credit balance.

The report shows three limits. A missing turn has no parent token report. An incomplete record has unknown fields, a reconciliation warning or known missing child data. The report also counts a Codex turn with one or more unreported spawns once in that column. An unpriced record has no cost estimate. These groups can overlap. A missing value does not mean zero. The labels are in the desktop and web catalogs. The existing mobile report uses the same totals and partial counts.

## Which calls count

| Path | Owner and evidence |
| --- | --- |
| Main chat, separate threads, tasks, channel turns, routine runs, model retries and backups | [Turn lifecycle](../../src/backend/agent/turn-lifecycle.ts) matches the external thread and source provider to a stored session. A fresh routine can use its own temporary session. Each attempt that reports usage counts. |
| Internal agents | Child work belongs to the root agent, session and turn. It does not add a user turn. A separate OpenBot agent with its own session keeps its own usage. |
| Side work | [Agent service](../../src/backend/agent-service.ts) and [tool-free generation](../../src/backend/agent/profile-generation.ts) observe side questions, profile drafts, channel summaries, memory and assistance reviews, investigations, follow-ups, finish checks, web search, voice summaries, thread titles and meeting replies. The selected agent owns the call. New profile drafts use the creation label until an owner exists. |
| Workflows and voice | Workflow text and media harness calls use the Workflows group. [Voice relay](../../src/backend/agent/live-voice.ts) accepts standard Codex token reports for the requesting agent. Handoffs use normal turns. Audio transport, media credits, standalone tools, account limits and token probes supply no equivalent model ledger. |

For thread settings, pass the resolved model on each turn start and keep the matching provider session. Preserve the external thread ID, actual client provider, turn ID and reroute events. [Codex](../../src/backend/app-server-client.ts) passes the requested turn model. [ACP](../../src/backend/acp-client.ts) passes the active session model. Direct usage metadata and Claude result keys take priority. The collector falls back to the recorded turn, session or agent default when the harness gives less information. A silent provider substitution cannot be verified.

## Reconciliation

- [Codex child routing](../../src/backend/agent/codex-usage.ts) follows spawn, resume, input and subagent activity links, including nested links. It queues early reports per client. Each child thread has one cumulative counter per owner session, across model changes. A new spawn starts at zero. A resumed child without a checkpoint uses total minus last as its starting point, or saves a baseline if last is unavailable. The first root report also uses the last request. Unknown child models remain unpriced. A restart retains counters but needs the link again. The router keeps up to 1,024 entries per map and 128 pending events per thread. Unlinked reports, evicted events and a silent child cannot supply token counts. This assumes Codex parent counters exclude child counters.
- [Claude Code](../../src/backend/claude-client.ts) merges stream and assistant copies by message ID. The installed SDK defines `modelUsage` as cumulative across the query, including Task agents, sidechains and compaction. Final `usage` covers the main loop of this turn only. For a single main model, combine its final fields with distinct child requests on that model. Use the larger of that evidence and the cumulative delta per field. Do not split an aggregate final across multiple main models. A request-only completion, ambiguous model match, correction or first resumed result is partial. Resume subtracts old transcript totals. A successful cost reset starts a new counter. Startup failures, missing IDs, model aliases and helpers outside the SDK pipeline limit coverage.
- [Antigravity](../../src/backend/antigravity-subagent-usage.ts) already reads local conversation summaries and generation metadata read-only. The query reaches eight levels and selects up to 200 recent descendants. It groups finished or killed children by conversation and model, removes repeated call IDs across retries and avoids adding thought tokens twice. The first scan establishes a cutoff for old history. A later prompt can collect a late result, attributed to the turn that observed it. Known unfinished, empty or unreadable child reports mark that prompt partial. An unavailable summaries file, a silent retry, absent model data or a child that completes after the last scan can still leave gaps. ACP prompt input excludes cache counts. Output includes thought tokens. Separate prompt responses count separately, including before a failed server retry. Child reports survive a missing parent response usage field.

[Collection](../../src/backend/agent/usage-collection.ts) and [database writes](../../src/backend/database/agent-usage.ts) keep per-field high water marks. For example, if cumulative input moves from 100 to 108 but the final request shows 12 new tokens, save 12 and advance to 112. A later total of 120 with 8 new tokens adds 8. Repeated reports do not add the same increase again.

[Pricing](../../src/backend/agent/usage-pricing.ts) uses a valid Claude list cost delta or the repository's dated model rates. It ignores guessed SDK costs and managed rates for this public API comparison. The Claude table assumes the existing cache write rate when no reliable cost delta exists. It does not infer a cache lifetime. Unknown rates, unsupported cache writes and ambiguous long-context splits stay unpriced. For example, the short Sol fixture uses 70 uncached, 20 read, 10 written and 5 output tokens.

```ts
const usd = (70 * 2 + 20 * 0.1 + 10 * 2.5 + 5 * 10) / 1_000_000;
```

## Two review passes

1. **Find omissions.** Traced [scheduled and interactive turns](../../src/backend/agent/drain-scheduler.ts), [reused generation clients](../../src/backend/agent/warm-generations.ts), [meeting replies](../../src/backend/agent/meet-work.ts) and the direct clients listed above. Added observers for side questions, profile creation, channel summaries and standard relay events. Checked child-only reports, missing Claude results and missing cache fields. A Codex child report does not hide a missing parent. A failed Antigravity server attempt reports its usage before a retry.
2. **Find duplicate counts.** Replayed early, repeated and stale child counters with two owners, nested work, model changes and a reopened database. Checked a Claude assistant message twice under the same ID, corrected final fields and a later cumulative catch-up. Checked repeated Antigravity call IDs, parent exclusion, a late child and a restart. Each measured increase counted once in the fixtures. Matched Claude model aliases before assigning request counts to prevent a second row or a false missing turn. Checked report sums against the owner, model, day and provider-day groups.

## Where the numbers appear

| Reader | What it uses |
| --- | --- |
| [Desktop report cache](../../src/renderer/src/features/usage/usage-report-cache.ts) and [web client](../../src/renderer/src/features/web-client/web-usage-port.ts) | The [worker](../../src/backend/database/usage-report-worker.ts) and its main-thread fallback use the same report reader. Provider cards, [charts](../../packages/ui/src/features/usage/UsageChart.tsx), daily rows, model and agent tables and [plan comparisons](../../packages/ui/src/features/usage/usage-savings.ts) reuse those figures. Skill loads have separate estimates. Do not add them again. |
| [Mobile server](../../apps/mobile/src/features/servers/screens/server-usage-screen.tsx), [agent details](../../apps/mobile/src/features/agents/components/agent-information.tsx) and [drawer](../../apps/mobile/src/features/servers/components/use-drawer-server-values.ts) | Server and agent reports use host analytics. Agent details can fall back to agent analytics. The drawer caches the last cost. The server list translates the workflow and profile creation groups. The maintenance name passes through unchanged. Profile creation and maintenance are report groups without agent detail pages. |
| [Desktop profile activity](../../src/renderer/src/features/settings/profile-activity-store.ts) and [mobile profile activity](../../apps/mobile/src/features/settings/model/use-profile-activity.ts) | Both request dated host analytics. [Server recaps](../../src/backend/database/server-recap.ts) sum the four token fields including reads, independently of the dashboard display preference. Message statistics use activity rows. |
| [Chat turn details](../../src/renderer/src/features/conversation/turn-steps.ts) and [assistance review](../../src/backend/follow-ups/assistance-review.ts) | The lifecycle snapshots known totals at turn completion. Chat subtracts known reads. Late results can change the report after that snapshot. Review uses session totals. [Host analytics](../../src/main/analytics.ts) reads per-turn model data. These readers do not create another token charge. |

## History and upgrades

No migration, backfill or new network field is required. The [report reader](../../src/backend/database/usage-report.ts) accepts old rows and optional child and partial flags. The checkpoint table holds outstanding spawn markers. The [import](04-usage-import.md) still copies only report rows. Stored costs take priority. The [agent label](../../src/renderer/src/features/usage/AgentUsagePanel.tsx) keeps `OpenBot Custom (maintenance)` separate. Do not import checkpoints or run a second collector in parallel.

On upgrade, compare child notification shapes, cumulative counter scope, SDK reset and resume behavior, cache semantics, rate dates, ACP retry paths and Antigravity SQLite and protobuf fields. Recheck whether parent totals include children. If upstream implements the same accounting, run the fixtures with each collector separately. Retire the Custom writer only when replay, missing reports, stored costs and grouped totals agree. Preserve the old record reader.

## Verification

Use only temporary fixtures. In the isolated checkout, use the serial check wrapper. The fake CLI scripts need a temporary directory with CommonJS defaults. In this checkout, the ignored .openbot-build/tmp/package.json sets `{"type":"commonjs"}`.

```sh
../check bun run typecheck:node
../check bun run typecheck:renderer
../check env TMPDIR="$PWD/.openbot-build/tmp" bun scripts/custom-provider-usage-e2e.ts
```

The [database fixture](../../scripts/custom-provider-usage-e2e.ts) interleaves owners and child events, reopens the database and repeats reports. The first dashboard snapshot has 1,500 processed tokens, 300 reads and 1,200 default tokens. Day, model, owner and provider-day sums must agree. A synthetic imported maintenance row adds 60 tokens and keeps its saved USD 0.123 cost. Separate cases cover retries, missing fields, aliases and ambiguous rates.

Run the same way with `codex-usage-metering`, `claude-usage-resume`, `antigravity-usage-metering`, `antigravity-subagent-usage`, `codex-subagent-steps`, `routine-fresh-session`, `backup-model-failover` and `usage-report-worker` in place of `custom-provider-usage`. All nine fixture suites passed in the isolated clone. Both type checks, Biome, the document links and the placeholders in 17 catalogs passed. The first four provider suites use fake providers. The remaining checks exercise integration paths. They do not prove live provider behavior. No live profiles, account calls, import or application launch are part of these checks.
The [Usage stories](../../src/renderer/stories/AgentUsage.stories.tsx) ran on loopback with a temporary home, temporary registry and synthetic data. Checked the Agent table visually, switched to Model and confirmed the incomplete-record label in Cache Hit Rates. In Long Model Names, the 390 px panel kept all nine columns reachable by horizontal scrolling through Output. Storybook logged reactive-read warnings in the chart Surface. The table and tab checks passed. Live chart refresh, installed clients, light mode and native mobile rendering remain unverified. Checked both mobile label keys in 17 languages and linted the mobile screen. The mock server was stopped.
