# Short Mixed Relief Segments

Successor CLOSED: docs/mixed-interval-current-cost-2026-10-31.md. Full GPU
construction and5052current composed-root gates now execute, but measured cost
is39.07% worse. The historical next-gate list below is not pending work or an
instruction to repeat the experiment. No ordinary installation is justified.

## Delta And Boundary

Successor to the parent-only whole-suffix gate. Short intervals at recorded
march positions now enclose BOTH the fine602 parent and point513 field plus
smooth edge weights. They do not require the actor's weight-one core. This is
different from the closed v4 point-core loop, which admitted zero jumps.

Research copies are in `.air-agents/release-validation/menu-route-96812632/`;
the private checkpoint records canonical paths. No ordinary renderer, scene,
physics, default, native host or public runtime was changed.

- `tools/candidates/point-segment-domain.mjs`: float64 enclosure of the actual
  stored projection formula, including anchor.w, nonorthogonal stored axes,
  correction term, signed grid scales and positional uncertainty. H crossing
  zero remains unknown. This is not a portable WGSL numerical certificate.
- `engine/terrain/height-range-query.mjs`: frozen prepared query now exposes
  `query.ancestor(bounds)`. It shares validated privately owned data and strict
  half-open bounds with exact DFS. XOR/common-prefix indexing reads one aligned
  ancestor range without a stack; extra cells make the bound wider. It changes
  neither samples nor geometry. Results report the clipped covered rectangle.
- `tools/analyze-mixed-relief-segments.mjs`: actual captured positions, shared
  min/max hierarchy and `boundPointField` composition. Selection/root words are
  mandatory and frozen; every executed helper is hashed. Missing root words,
  duplicated/fractional rays and uncoupled output words reject the analysis.

## CPU Gate

The authentic b4413a60 capture and explicit traces select four rays
280/423/571/580, 17 recorded steps each, and reaches16/64/256m. Each uncertainty
model has204 proposals and3468 nominal witnesses, NOT204 independent rays.
The 0.05m positional model is exploratory, not an established GPU error bound.

| Model | Exact Useful Proposals | Ancestor Useful Proposals | Exact Logical Nodes | Ancestor Logical Nodes |
| --- | --- | --- | --- | --- |
| 2m | 95 | 91 | 4061 | 294 |
| 0.05m | 145 | 141 | 4067 | 294 |

Useful means positive-outside-band and covering more than one recorded march
position. Proposals overlap; their counts CANNOT be summed as saved queries.
90proposals per model have mixed actor weights. All sampled fields are enclosed;
the coupled omitted-height control violates all3468witnesses per model.
Logical node counts are NOT GPU timing, occupancy, memory bandwidth or FPS.

At2m, ray280 has ZERO useful ancestor proposals. The other rays first admit at
recorded step64. At0.05m all four first admit at step0. Do not hide the remaining
numerical-bound obligation by selecting the more permissive model.

## Actual GPU Gates

RTX3060Ti/NVIDIA617.42/Vulkan, existing bounded headless buffer fixture. No GUI
or browser actions, no new server, no long-running GPU/CLI job remains.

1. The original captured `globalReliefField` evaluates6936nominal witnesses
   against CPU-built bounds. Both models:3468checks,0violations, all completion
   markers,0GPU errors. GPU radial-only control rejects all6936witnesses.
2. `tools/candidates/point-segment-domain-wgsl.mjs` constructs point-coordinate
   intervals ON GPU and compares against the stored `pointHeightCoordinate`.
   Both models:3468checks,0violations,0flag mismatches, all markers,0GPU errors.
   Maximum X/Y spans are5.926/8.207nodes at2m and5.788/8.081at0.05m. A post-read
   zero-width midpoint control discriminates all408cases; it is NOT a GPU
   omitted-producer mutation. Fixed arithmetic/trig margins remain empirical.

These gates share positions; do not advertise13872unique positions or full-root
validation. Pipeline creation123.949ms/51.658ms is for small diagnostic modules,
cache state unknown, NOT production Solar compilation or scene startup.

Stager/verifier: `tools/stage-mixed-relief-enclosure-gpu.mjs` and
`tools/verify-mixed-relief-enclosure-gpu.mjs`. Full fixture descriptors, modes,
groups, dispatch, output sizes, completion shape, code and input hashes are
checked. New staging hashes the exact parsed range bytes and complete fixture.
The two executed legacy receipts predate fixture hashing; final verification
explicitly labels this and records the descriptor hash AT VERIFICATION. It does
not rewrite old receipts or claim a submit-time descriptor hash was captured.
Final shared-API CPU cases/summaries are identical to measured original inputs;
GPU work was not rerun merely after metadata/verification hardening.

51combined focused tests PASS, plus5descriptor/mode negative tests and1verified
real-DSM test PASS. Independent Codex tests/review cover ancestor original-node
oracles, odd edges, signed zeros/subnormals, ownership, dense projection/error
witnesses, invalid inputs and provenance failures. No full-suite/build result
is claimed for these research-only changes.

Tests default to repository-relative evidence/fixture paths. For an isolated
workbench, set `AIR_RELIEF_EVIDENCE_DIR` to the existing raw-capture evidence
directory and `AIR_MIXED_RELIEF_GPU_FIXTURE_DIR` to the measured point-domain
fixture directory. Missing optional local captures are explicit skips, not PASS.

## Current Baseline And Next Gate

The1025query traces are HISTORICAL, not today's public solver. Existing
`blend-erp-composition-v1-rows.json` already reports293/267/270/296queries for
these four rays after published composed ERP. Do NOT time against old1025queries
or scale historical proposal counts into an improvement over the current game.

Completed CPU/field/point-projection gates must not be repeated unchanged.
Next required work is a cheap GPU common-ancestor consumer plus on-GPU parent/
radial/weight composition, checked on CURRENT composed-source actual callers,
including all5052ray roots and budget-exhaustion behavior, with discriminating
underbound controls. Then uninstrumented component and total-frame cost; only
after a useful result should host/ABI/default work proceed. Continuous numeric
safety, full images, foreground FPS, native/browser parity and deployment remain
OPEN. A wide sampled enclosure is not permission to discard real terrain.
