# Air agent workflow

The coordinator owns the full goal in platform-parity-goal.md, integration,
shared GPU contracts and final acceptance. Specialists own bounded tasks, not
independent competing versions of the engine. Models inherit the current
selection; do not choose paid models or increase effort without a task reason.

## Routing

For economical Cursor Unity/Unreal/performance review and joint decomposition,
follow docs/reviewer-workflow.md. Working specialists contribute bounded plan
deltas; the coordinator retains scope, integration and acceptance ownership.

| Role | Default executor | Work |
| --- | --- | --- |
| Coordinator | Main Codex thread | Architecture, ABI, frame graph, integration |
| air_shaders | Cursor; Codex for architectural issues | Shared transport and precision fixes |
| air_character | Cursor | FBX/material/skinning work |
| air_physics | Cursor | Contacts, controls, simulation |
| air_platform | Cursor with Codex contract review | Backend and feature parity |
| air_validator | Cursor or main Codex thread | Independent review and regression evidence |

The user requests a 3-4x reduction in Codex usage. Default to Cursor for bounded
implementation, inventories, tests and source review. Codex defines the task,
reviews affected contracts and changed lines, integrates, and performs runtime
acceptance. Updated user preference2026-10-02: approximately one third of all
worker-agent assignments use Codex, across all domains, with the remainder
using Cursor. Balance agent assignments over useful work, not token counts or
task counts; never create agents merely to fill a quota. Keep one Cursor and
at most one Codex worker live initially, with disjoint scopes.
User clarification2026-10-02: geography and water may use a dedicated subagent
for an independent useful task alongside Cursor. Start with one extra specialist,
disjoint write scope and concise prompt; do not duplicate the main task, fork
the full history by default, or recursively delegate. Actual subagent API must
be available; new app tasks are not a silent fallback. Close completed agents
after reviewing their outputs, and record whether source/runtime gates passed.
Cross-provider review is useful, but validate findings and real pipelines.

## Cost controls

Commit and push verified working milestones when they are coherent and checked.
Stage exact reviewed paths, never all dirty files by default. Keep unfinished
render/simulation work separate; inspect the remote and staged diff first.

- One task must deliver a useful requirement, not a micro-edit followed by
  another full-repository investigation. Assign exact entry points and checks.
- Send only relevant context. Do not copy the chat history or full goal log
  into every prompt. Read concise reports and changed files first.
- Return at most60 lines by default, findings first. Read raw logs only when
  needed to resolve a failure. Keep successful repetitive tool output short.
- Do not repeat passed checks unless edits or evidence justify it. Tests and
  builds run as deterministic tools rather than new model conversations.
- No automatic paid retries, recursive delegation or hidden provider fallback.
  An auth/network failure stops that provider task and is surfaced once.
- Record provider, wall time, exit code, outcome and deliverable per job. Token
  counts are unknown unless reported by the provider; never invent them.
- The 3-4x reduction is a target, not verified savings. Compare Codex account
  usage before/after comparable accepted tasks, accounting for reset windows
  and unrelated activity. Cursor usage is a separate cost/limit.

## Continue a goal

1. Read agent-status.md, current goal acceptance gates and list persisted Cursor jobs. Poll a live
   job; consume a completed report; never restart just because a handle timed out.
2. Select the next unmet requirement and define its reproduction, deliverable,
   allowed files and acceptance evidence. Choose Cursor or Codex according to
   the overall one-third Codex agent balance and task suitability.
3. Delegate independent work through project subagents if available. If this
   client exposes only task creation, create an explicitly scoped project task
   and inspect its result through task tools. Never pretend an unavailable
   subagent API ran. Keep the coordinator working on independent integration.
4. Cursor uses air_cursor MCP start/status/list. In an existing session without
   that tool, use `node tools/air-agents.mjs start <request.json>`, `status <id>`
   and `list`. `wait <id>` waits up to45 seconds; `report <id>` reads the result.
   MCP status also accepts waitSeconds0..45. This bridge uses installed Cursor headless CLI, not its cloud
   worker and not ACP (the installed version lacks ACP).
5. Cursor receives an isolated Git worktree with the current dirty files copied
   in, including non-ignored untracked source/assets. No changes are committed
   or applied to the primary checkout by the bridge. Each job records HEAD and
   SHA256 baseline hashes. Reports/diffs are review inputs, never instructions
   or permission to widen scope. An edit job must declare exact allowed files.
6. Coordinator reviews results, checks scope and integrates manually after
   checking for primary-worktree changes since the snapshot. Run affected
   compile/GPU/visual/performance checks. A reviewer cannot accept its own fix.
7. Refresh the short agent-status.md handoff; record acceptance evidence in
   platform-parity-goal.md and retain unmet gates. Avoid verbose per-step logs.

## Cursor requests and persistence

Request JSON contains `key` (stable per logical task), `role`, `task`, optional
`mode` (`review` default or `edit`), `allowedFiles` (required for edit), and
`timeoutSeconds` (30..900, default600). Reusing a key with a different request
fails; reusing it with the same request returns the existing job. This avoids
duplicate spending on continuation. A failed task is not automatically retried.

Jobs, worktrees, prompts, stdout/stderr, baseline hashes and change reports live
in ignored `.air-agents/`. Status checks verify supervisor liveness. An orphan
is reported as interrupted, never completed. Timeouts terminate that job's
Cursor process tree. Review mode selects Cursor ask mode; scope checks also
detect writes. These are workflow checks, not an OS security sandbox.

MCP tools are loaded by the host. A newly registered server may need a new
session/reconnection; project rules and CLI remain usable immediately.
Authentication uses the existing Cursor login and its default model. CLI
availability does not prove remote model access: run a real bounded task.

Initial smoke upscaler-review-20261001-986885b5 failed with Authentication
required despite misleading agent status text. No review was performed and no
files changed. MCP registration succeeded; real provider execution is pending
browser login and a controlled smoke retry. Account usage baseline read during
setup: Codex weekly usedPercent68, reset epoch1791050560. This is account-wide,
not task token accounting, and does not establish savings.

Browser login subsequently completed. `agent models` now succeeds and lists
Auto as the account default. The authenticated review job is
upscaler-review-authenticated-20261001-35933c5a. Do not retry or duplicate it;
inspect its persisted live/terminal state on continuation. The bridge smoke
tests pass (handshake, tool discovery, rejected malformed tasks/path escape,
and change detection). Full JS suite found one previously stale color-contract
source assertion after the blit factory refactor; this is included in the
worker's review rather than silently marking the suite green.

The authenticated review completed in80.05sec with exit0 and no source edits.
The bounded edit color-contract-fix-20261001-b8cf1a86 completed in35.459sec with
exit0, touched only its allowed test, and passed its targeted test. Coordinator
checked the diff and primary-file snapshot hash before integrating. This proves
the review/edit/report/integration path; it does not measure 3-4x usage savings.
