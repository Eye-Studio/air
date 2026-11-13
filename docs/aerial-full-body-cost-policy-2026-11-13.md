# Full-Body Cost Selection: Trial In Progress

Prior demand volume passes stored HDR/display checks but fails its all-state
cost protocol. It has strong measured ground-view benefits and weak/regressing
horizon cases. Those old results are not acceptance for a new selection policy.

New QA-only mode `AIR_ROCKET_AERIAL_FULL_BODY=1` installs the actual host policy
wrapper before RHI creation. It retains every existing rejection and additionally
requires bodyCoverage exactly1 (all64angular-disc cost cells included). Other
views retain canonical atmosphere; no scene-name or Sun-angle switch. This is
not terrain visibility, transport quality or whole-frustum certification.

Admission requires the existing demand-volume paired-cost run with fresh
post-cost HDR: AERIAL_VOLUME, AERIAL_VOLUME_DEMAND, AERIAL_RGB_COST,
AERIAL_POST_COST_HDR plus existing near-ground/UI/residency/view/Sun flags.
Malformed flags and wrong combinations reject. The mode is default OFF and
does not alter ordinary engine modules, server or selected production source.
Receipt and exact helper bytes are retained. Policy call counts include host
preflight checks and do NOT prove a GPU path ran: per-state RHI selections and
pass evidence must establish actual canonical/volume dispatch.

Before promotion, run fresh same-source ABBAAB whole-frame measurements and
HDR/display comparisons, including moving-camera threshold transitions. Require
the original quality and safety gates, useful gains in admitted ground states,
and no new GPU work in rejected views. Do not claim an inactive canonical view
became faster or reinterpret the previous all-state rejection as success.
The old verifier is not sufficient to qualify this different selection policy.

Independent `tools/aerial-full-body-cost-evidence.mjs` validates the explicit
receipt, balanced positive counters, actual selection/coverage and three volume
pass presences. It normalizes pass labels only, then calls the original RGB cost
evaluator unchanged (all-state/pair safety, drift, allocations and5%ground gain).
It never grants quality/source/runtime acceptance. Five adversarial evaluator
tests and two policy tests pass; runner syntax checks.

GPU trial is live in `.air-agents/aerial-full-body-cost-20261113`, owner parent
19668/child6020. First pair confirms volume active at ground coverage1 and
canonical at horizon coverage.375; do not qualify partial timing rows as a win.
Full repeated cost, post-cost images, source and moving-camera verification
remain pending. No ordinary FPS, native parity or deployment acceptance.
