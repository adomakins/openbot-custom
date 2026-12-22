### Added

- Usage shows input, cache reads, cache writes and output for each agent and model. It flags missing counts and unavailable cost estimates.

### Fixed

- Usage could miss Codex child agents, Claude Code final token counts and Antigravity retries. Each model now uses its own rate when available.

- On desktop, selecting an agent with its thread list expanded opens the main chat.
  Previously, it could reopen a side thread. With the list collapsed, selecting the current agent keeps the active chat.
