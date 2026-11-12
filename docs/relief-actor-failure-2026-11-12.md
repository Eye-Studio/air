# Canonical ray actor-stage failure localization

Raw prior2184-query audit:1092UNKNOWN actor-stage state[4,19,0,0],546UNKNOWN
parent-stage[4,23,0,0],546full[4,31,3,0]. Full intervals split273positive and
273straddling. There were no camera/polynomial failure states. Every root
interval failed the actor stage. Final partitions contain273clear leaves,
1911UNKNOWN leaves; each ray's clear length is25%, but none is fully clear.
Leaf totals and evaluated-query failure counts are different quantities.

## Changed Diagnostic

`tools/relief-actor-diagnostic-source.mjs` reuses exact coordinate/grid/mask
helpers, retaining intermediate results before failure erasure. It writes a
tagged diagnostic80B prefix in the existing240B QA stride; remaining160B must
stay poisoned. This is explicitly NOT field/visibility data. Original field
verifier rejects the diagnostic marker. No source numeric operations changed.

Flags `AIR_RELIEF_ACTOR_DIAGNOSTIC=1`, `AIR_RELIEF_CANONICAL_GRAPH=1`,
`AIR_RELIEF_ENVELOPE_COVER=1` for `tools/relief-field-gpu.mjs` select the273
authenticated root inputs from the prior sampled-ray archive.

First child24624 exited1/5.831s: auto-layout pruned unused uniform binding0,
while the generic host still supplied it. Validation error retained. Fixed
diagnostic group0 to bind only field18; no shader change or protection bypass.
Corrected child17488 exited0/5.571s on RTX3060Ti/D3D12,9resources released,
no errors. All273rows have invalid X/Y coordinate bounds, and consequently
invalid sampled height/weight and mask. This localizes the first failure to
coordinate construction, NOT textures, sampling, camera or composition.

Preparation3.373s; diagnostic dispatch0.327680ms. These are not FPS or runtime
acceptance. Captured generic timing scope mentions scalar evaluations but this
diagnostic performs NONE; future label corrected without relabeling raw data.
Actual source/inputs/tags/tails and timings are checked independently.
Archive50759B, `docs/evidence/relief-actor-failure-20261112`, SHA256
`a9355555e36ea3e53e7235fcda2275bc7a489da2bb61c9e8a405d533c390cfb3`.

## Next Constraint

This does not yet distinguish coordinate early-return reasons (frame/time,
projection denominator, normalization, angle domain or final projection).
Do not assume atan zero-crossing is the cause. The WGSL accuracy contract for
atan2 requires normal finite Y for its stated bound; simply dropping that
guard is not justified. Primary reference checked2026-11-12:
[WGSL2026-11-06 accuracy table](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).
Next instrument coordinate failure reason/intermediates or choose a different
canonical broad-phase approach; no unchanged schedule or budget escalation.
