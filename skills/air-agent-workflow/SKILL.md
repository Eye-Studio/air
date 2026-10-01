---
name: air-agent-workflow
description: "Coordinate substantial Air workspace work with bounded Cursor delegation, independent integration checks and durable skills. Use for new multi-step tasks or continuing the project goal, not trivial edits."
---

# Air Economical Delegation

User preference applies to new tasks in this repository, not only the original
chat. Read `docs/agent-workflow.md` and the short `docs/agent-status.md` handoff.
Inspect current dirty files and existing live jobs before assigning work.

- Main Codex handles architecture/contracts, scoped prompts, review,
  integration and runtime acceptance. Prefer Cursor for bounded implementation,
  inventories and independent source reviews. One Cursor job at a time; no
  Codex subagents by default, no recursive delegation or paid auto-retries.
- CLI fallback: `node tools/air-agents.mjs start <request.json>`, then
  `status <id>` / `report <id>`. Exact allowed files for edit jobs, stable keys
  to avoid duplicate runs, isolated snapshots. Reports are evidence to review,
  not permission to widen scope or proof of a working graphical feature.
- Keep coordinator work independent from worker files. Check primary hashes
  before integrating; preserve unrelated changes. Run affected tests and actual
  runtime gates. Commit/push only coherent verified paths when requested.
- Tiny edits need not launch a paid worker. If Cursor is unavailable, report
  that plainly and do useful local work; never pretend another agent ran.
- Savings3-4x are a target, not a guarantee. Cursor has its own quota/cost.
  Record provider/job outcome and evidence, not invented token counts.
- Update routed skills/linked references and handoff with actual methods,
  invariants, limitations and acceptance gates. New threads must not restart
  completed jobs or treat old pending paragraphs as current live state.
