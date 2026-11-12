# Portable small angles with full parent/camera mix: insufficient alone

Strict `portableAngles` opt-in in `tools/canonical-relief-field-source.mjs`
retains the already explicit `pointHeightAngleFinite` source policy and matching
finite-angle bounds, while restoring original full-mix `globalReliefField`.
Opaque actor shortcut remains disabled. `tools/relief-split-source.mjs` supports
the same bounds policy only with canonicalGraph/full-mix mode; other experiments
reject. Defaults and explicit false remain byte-exact to historical source.

This deliberately changes small-angle mathematics: for positive X>=1 and
|Y|<=X*2^-12 it uses Y/X, otherwise atan2. It is NOT general bit-exact atan2.
The existing interval implementation partitions linear/atan domains rather
than simply dropping the normal-Y guard. No production source was modified.

## GPU Qualification

Full-field child16520 exited0/75.266s on RTX3060Ti/D3D12. All12305sampled
scalar records still match the independent original recording, all1611known
contexts enclose8055samples/eight components;850UNKNOWN. This is sample
agreement, not universal source equivalence. Pipeline preparation58.917s;
field+five-reference-samples dispatch7.340032ms,9resources freed/noerrors.
Raw589164B: `docs/evidence/relief-portable-full-mix-20261112`, SHA256
`3d15da03bb0e5ad85c6b9485cb7e2f27136e86f348ef550c40ba24f6119f6adf`.

Changed split/ray child20576 exited0/17.687s. Five fixed batches match the
new monolith; missing camera suppresses1611known results. Actual273Sun rays,
8query limit:2184queries, **0complete clear/273UNKNOWN**. Root failures move
from actor stage[4,19,0,0] to parent stage[4,23,0,0] in all273cases. Across all
batches1638queries fail parent;546complete. The angle change removes the actor
domain obstruction, but merely exposes the next obstruction. It does NOT
avoid any canonical full-ray fallback at this budget.

Four adaptive five-pass GPU totals sum7.929856ms, excluding host/upload/readback.
Different sequential load, NOT a paired regression claim versus old1.049ms.
11resources freed/noerrors. Raw235793B:
`docs/evidence/relief-portable-rays-20261112`, SHA256
`9512dc26f6bd7bce44703ee75274c53a62761a0a50f44ff6832090324cb848dc`.

Sixteen focused source/current+legacy evidence tests pass. Explicit policy
markers, rebuilt source/input/reference identities, full bound-prefix equality,
missing-camera control, scheduler replay and complete partitions are checked.
Old-source verification cannot silently accept changed-angle recordings.

## Decision

OFF. Do not activate or claim RocketFPS fixed; compilation remains too slow,
and all sampled rays still require fallback. Do not rerun unchanged, raise the
query budget or spend another sequence of isolated stage probes without a
whole-consumer cost rationale. Review existing terrain grid/mesh acceleration
and cheaper canonical broad-phase reuse before extending this expensive
interval path. Full scene quality, exact fallback and shared platform contracts
remain required. No deployment follows this rejected performance route.
