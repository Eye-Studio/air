---
name: air-agent-workflow
description: "Coordinate substantial Air workspace work with bounded Cursor delegation, independent integration checks and durable skills. Use for new multi-step tasks or continuing the project goal, not trivial edits."
---

# Air Economical Delegation

User preference applies to new tasks in this repository, not only the original
chat. Read `docs/agent-workflow.md` and the short `docs/agent-status.md` handoff.
Inspect current dirty files and existing live jobs before assigning work.

- Main Codex handles architecture/contracts, scoped prompts, review,
  integration and runtime acceptance. User clarification2026-10-02: roughly
  one third of all worker agents should be Codex, not only geo/water specialists;
  the remaining workers use Cursor. This is an agent-assignment balance, not
  a token, task-size or concurrent-agent quota. Never spawn work just for a ratio.
  Keep one Cursor job and at most one Codex worker live initially. No recursive
  delegation or paid auto-retries.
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

## Geo And Water Specialists

User authorization2026-10-02: geography and water may use dedicated subagents
for independently useful tasks while Cursor handles implementation. Start with
at most one additional specialist; use disjoint files, a small self-contained
prompt and relevant skill, not the entire conversation. Examples: geography
datum/seam/precision or asset-integrity review; water conservation/moving-vessel
or optical-medium verification. Do not duplicate the coordinator/Cursor task.
Use actual spawn_agent when exposed; do not create a new app task as a silent
substitute. Keep immediate blocking work local. Review returned changes/tests,
record outcome and close completed agents. Savings are still unmeasured.

Latest implicit finite-floor CPU force candidate: `docs/implicit-floor-force.md`, `engine/water/implicit-floor-force-reference.mjs`. Local queried densities preserve raw weighted fluid/glass gradients without a global floor list, including outward 8-epsilon CPU membership. Actual483fluid/631glass/868floor equivalence;64spills require29184explicit floor nodes but preserve local forces. Independent weighted complete-CSR oracle cross-checked against small all-pairs and frozen energy differences. Padded4h real GPU dependency required; strict4h/3h negative fixtures. 1681JS/zero failures/39.9306s and web build passed. Cursordbd7f071 completed 395.89s/two files/no violations; Codex Poincare derivation review closed, both findings addressed. No live workers/tests/builds. This is CPU proof, NOT GPU implementation or ordinary water/performance delivery; ordinary16384 producer still fails. Next shared GPU local-force implementation/rounding/root feedback, then full pour/optical puddle/cost/native. Existing4176/IAB2/tab14 untouched/paused. Full goal OPEN. No public deployment. User notification policy: never send Telegram diagnostics unless explicitly requested; retain genuine deployment notifications.
