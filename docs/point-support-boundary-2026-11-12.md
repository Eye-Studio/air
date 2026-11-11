# Point Grid Support Boundaries

## Shared Model

`engine/world/point-grid-value-envelope.mjs` accepts boolean supportCrossings,
defaultfalse. The original texel-rectangle certificate is checked BEFORE any
clipping. Opt-in queries only in-support bilinear neighbors, computes the inside
sampler height/weight bounds and unions BOTH components with outside zero.
Negative heights and polynomial weight overshoot are retained; no output clamp,
terrain data omission, quality/cap change or unknown-as-miss shortcut is added.
The result bounds sampler outputs, NOT the final blended surface in isolation.

`buildComposedReliefEnvelope` snapshots the option aspointSupportPolicy and passes
it to both actor and camera samples. Defaults remain strict. The existing
signed-weight polynomial/affine/opaque policies are separate explicit options.
All use the same immutable grids. Complete-field composition still rejects
unsupported coordinates and out-of-contract weight domains.

## Actual GPU Qualification

Owned9460 TERMINAL0/607.844ms; NVIDIA RTX3060Ti/DawnD3D12. Canonical unchanged
pointHeightSample is extracted from the authenticated delivered atmosphere
source, not replaced by a substitute sampling formula. Explicit grid coordinates
exercise39rectangles across real actor/camera fields and one appended synthetic
negative9x7grid; real packet prefix is unchanged.

975actual samples (650real actor/camera data and325synthetic grid, notworld
positions):435outside,540inside,270exact edges and180negative controls.
Outside returns height=weight=0. Exact edges retain nonzero height while weight
is zero; replacing their height with zero fails the test. All sample values fit
their CPU intervals. Four buffers released, no GPUerrors. Preparation64.981ms
is not a runtime/frame performance measurement. Coordinates are supplied
explicitly: this does not qualify projected coordinates or the whole field.

`tools/point-support-boundary-{fixture,gpu,evidence}.mjs` reconstruct frame/data
offsets, input bytes, source/sampler WGSL, atlas recipe, cases, interval bounds,
raw outputs and signed/outside/edge witnesses. Full real source packet is reused
from archivea1f9e060, not duplicated in the new archive. The binding includes
252appended synthetic bytes; SHA/length and construction recipe are retained,
not claimed as independent GPU binding readback.

Archive `docs/evidence/point-support-boundary-20261112`:46301bytes,
SHA256 `d69cf5e98b1d05ab8e0a53590f396946f52c96a49ec180f89e0f8461f2f10e9b`.
23focused tests pass, including all edges/corners, signed heights, exact clipping,
invalid certificates, snapshots, historical default output replay and corruption/
allzero controls. Original historical sampler-model source retains SHA
`b436a491f72e551a79b8a346deecb978b55ab1401c11ec7c0e170ef9887e18b3`;
old GPU captures are not repinned as executions of this new model.
Independent review found that intervals alone could admit zeroed transition
weights. Offline verification now requires positive transition weights and exact
plateau ones: retained output has176transition samples and75authored plateau
samples. A targeted zero-transition negative control rejects. This strengthens
the reader; it is not a new GPU execution or alteration of captured source bytes.

## Actual Traversal Limit

Composed policy with opaque+affine+signed-height+support crossings still encloses
9575retained whole-field GPU values/577new contexts, with all default results
unchanged. This is reuse of retained field evidence, not a new whole-field GPUrun.

The SAME273clipped rays at SAME128query cap now use18803queries instead of34944.
No budget-exhausted leaves remain. All273results still UNKNOWN:283remaining
leaves have actor-coordinate atan2-zero-domain failure. All other leaves are
positive within this CPU operation model; interval partitions remain gap-free.
Fewer CPU queries is NOT a reported GPU speedup, completed ray or FPS fix.

The next gap cannot be dismissed by loosening atan2 admission. The
[WGSL2026-11-06 accuracy table](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy)
limits its finite ULP guarantee to normal finitey and supportedx; the function
description also identifies unbounded subnormal-input error. A portable
zero/subnormal-angle path needs an explicitly defined shader operation graph
and matching bounds, plus independent GPU controls. Do not silently certify the
unchanged atan2 implementation across that domain or return a clear ray.

No application shader/default/deployment changes. Full project remains ACTIVE.
