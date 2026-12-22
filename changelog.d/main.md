### Added

- Usage shows input, cache reads, cache writes and output for each agent and model. It flags missing counts and unavailable cost estimates.

### Fixed

- Usage could miss Codex child agents, Claude Code final token counts and Antigravity retries. Each model now uses its own rate when available.

- On desktop, click the current agent once to return to the main chat from any thread.
  This also works when active threads appear automatically or the list is collapsed.
  Selecting another agent resumes its conversation only when its list is collapsed.
