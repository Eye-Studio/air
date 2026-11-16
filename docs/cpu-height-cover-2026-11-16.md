# Bounded CPU Height Hierarchy Covers

Shared world-data improvement and explicit reference-model option. Not ordinary
scene activation, a new GPU run, continuous field clearance or an FPS fix.

## Existing Structures Reused

`engine/world/height-envelope.mjs::buildHeightEnvelope` already owns one copied
min/max pyramid. Its exact query may recursively visit many nodes on large or
edge-heavy rectangles. `queryCover(rectangle)` now reuses the SAME levels, with
the same half-open rectangle/wrap/clamp admission. No second pyramid or assets.
Normalization is shared with exact query; default exact outputs remain unchanged.

For each of at most two periodic-X ranges, choose the smallest existing dyadic
span at least the requested width AND height. Such a rectangle intersects at
most2x2nodes. Union their bounds: at most8node pairs, plus bounded logarithmic
level selection. Return frozen `{min,max,nodesVisited,kind:'cover'}`; never call
this an exact rectangle reduction. Extra texels can widen the result.

Raw CPU F32 extrema, including subnormals, remain unchanged. This API does NOT
apply GPU FTZ reserves or account for bilinear/weight/coordinate arithmetic.
Callers must include all bilinear neighbors and establish geographic coverage.
The8node bound is logical data access, not measured memory traffic or frame time.

## Composition Route

`buildComposedReliefEnvelope(packet,{heightQuery:'cover'})` explicitly routes
existing parent/fine/actor/camera queries to covers. The immutable model marks
`heightQueryPolicy:'conservative-cover'`; `gpuCertified` remains false. Existing
coordinate, arithmetic, source model and UNKNOWN gates are unchanged. Wider
texel covers may lose admission or make fields less decisive; they cannot be
used to force clearance. Omitted/explicit exact policy preserves old outputs.
No UI setting, renderer default, GPU bindings or native shader export changed.

## Verification

Independent Codex worker added five brute-source tests: odd/rectangular/singleton
grids, randomized rectangles, periodic seams/multiple wraps, clamped exterior,
raw subnormal/extreme values, input ownership and malformed rectangles. Tests
use source texel scans, not the pyramid as their own oracle. At most8node pairs
are observed; payload accounting <=64bytes is logical, not measured traffic.

Coordinator parity test reuses the actual height-envelope-cover-20261112 GPU
receipt. All1022valid rectangles choose the same number of nodes.876normal
CPU extrema exactly match GPU;146subnormal cases are enclosed by GPU's widened
FTZ envelopes. No GPU rerun or changed archive/source/timing pins were needed.
Existing raw GPU query/cover verifiers still pass unchanged. Composed-route tests
check explicit admission and that known cover fields enclose exact-model fields;
UNKNOWN remains without a field/miss. This is finite regression testing, not
arbitrary-input or whole-ray certification.

## Next Gate

Use bounded covers only as part of a real multi-cell/region strategy whose total
work and useful progress beat scalar stepping. Single-cell prefix was already
rejected in primary-cell-prefix-2026-11-16.md. Broad parent angle domains still
remain UNKNOWN. Do not rerun that workload merely because a CPU cover API exists.
Full consumer/ordinary FPS/startup/platform gates remain open.
