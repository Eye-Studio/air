# Economical Specialist Review

User request2026-10-29: Cursor Unity/Unreal reviewers and a performance owner;
working specialists participate with the coordinator in decomposition. These
are review perspectives, not people with claimed employment histories.

## Decomposition Before Implementation

Coordinator sends a short proposal: requirement, affected files/owners,
dependencies, known evidence, open question and acceptance/performance budget.
Use phase=decompose for the relevant specialist or reviewer, mode=review.
Ask for missing work, unsafe assumptions, disjoint assignments and the cheapest
decisive test. Coordinator records accepted/rejected deltas with a reason before
assigning implementation. A contributor is not a second competing orchestrator.

Existing workers return a short decomposition delta in their final report:
new dependencies, evidence that invalidates the plan, next useful slice and
remaining acceptance gaps. Reuse this report; do not pay to reread the full tree.
Re-engage a completed worker only for a concrete unresolved question in its area.

## Review And Performance Gates

- air_unity_reviewer: SRP/data-oriented ownership, visibility, assets and separation.
- air_unreal_reviewer: pass graph, shader closure, streaming, large worlds and lighting.
- air_performance_reviewer: matched CPU/GPU, memory and cold/warm startup evidence.

For a major architecture/release milestone route both engine perspectives and
the performance gate, serially and scoped to the changed contracts. For an
ordinary patch select only the relevant reviewer; do not run three full audits.
Rendering/simulation changes need the performance gate before a speed claim.
Source review may run before runtime evidence; it does not replace measurement.
Findings lead to an assigned fix, a reasoned rejection or an explicit open gate.
The coordinator owns integration and final runtime/public acceptance.

## Cost And Liveness

Keep one Cursor job at a time, bounded scope/timeout and reports <=30lines.
Do not start persistent monitoring agents or idle review loops. Do not copy
chat history or repeatedly audit unchanged code. Codex receives compact deltas
and inspects affected code/evidence, not every worker transcript. Retain the
approximately one-third Codex assignment preference without manufacturing jobs.
No automatic paid retries after a timeout. Check the same handle and distinguish
a finished draft from an accepted result. Non-model auth/models checks permit a
new useful dispatch but do not guarantee execution will finish. Report actual
provider outcome; token savings remain unmeasured unless usage data proves them.
