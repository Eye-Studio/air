# Selected Terrain Work: No Admission

## Measured Decision

Two distinct QA candidates preserve the retained native frame but neither
passes the fixed 5% component-cost gate. No production shader/RHI/default
change, DX12 matrix, browser acceptance or deployment. Do not continue tuning
their branch locations or margins based on these results.

Same replay EXE `95b09e928c1484091922c30cba3d80840c357effd2b8f4efbfe57cbfa07240b8`,
RTX3060Ti/Vulkan, retained Earth217, 788x559. Contiguous sequence A/B/A/C/A:

| Arm | Median GPU ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original A0 | 19.168384 | 19.700288 |
| B: normal only after mask | 19.009792 | 19.970400 |
| Original A1, shared control | 18.942800 | 19.862624 |
| C: owned terrain prefix | 18.728736 | 19.193088 |
| Original A2 | 19.491616 | 20.939552 |

B gains 0.8274% versus A0 but REGRESSES 0.3537% versus A1; p95 worse than
both. C gains only 1.1301..3.9139%, below 5% versus both controls. A0/A1 drift
-1.1769%; A1/A2 drift +2.8972%. A1 is literally the same completed 20-draw
control in both comparisons, not a separately launched repeated measurement.

Each arm 20 checked draws, first four retained warmups and remaining 16
summarized. 16 untimed reheats precede each checked draw; inputs are restored
again after reheat, output poisoned and fully read. Same five-stage grouped
component, original dispatch/tiles/bindings/384-byte ABI. No profiler or
concurrent owned GPU/build work, no clock/counter/driver/security modification.
These intervals are not whole-frame or browser FPS.

All 100 UNIQUE checked outputs have canonical native SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite values. Original 460 browser halfword differences/max 0.087890625
remain; all children exit 1 under unchanged strict comparison. Two preliminary
draws per candidate also matched; their cold/variable times are not cost gates.

## Methods

`tools/specular-visible-relief-normal.mjs` replaces only the hit-wrapper block:
run the SAME `intersectGlobalReliefDistance` call, test SAME root threshold and
mask, then reconstruct the SAME `globalReliefNormal(ro + rd*t)` only when that
normal is consumed. Global root/normal/patch/mask helpers remain byte-identical.
This is semantically simpler than geometry shortcuts, but measured cost is
negligible here. Compiler sinking/elimination is possible, not established by
SASS inspection; do not claim a count of saved GPU instructions.

`tools/specular-terrain-ownership.mjs` hoists the existing explicit terrain
query exactly once after the radius guard. A positive hit STRICTLY beyond the
original position-scaled terrain floor may return early if ONE validated
masking patch owns the CLOSED prefix from launch through that hit. For real
arithmetic, earlier/equal global roots are masked and later roots cannot win;
the existing terrain normal/t/isTerrain and selected body distance follow.
This is NOT the preceding nearest-loop checkpoint or a combined candidate.

Atlas uses existing `terrainAtlasActive`/`terrainAtlasPatchBase` validation;
legacy uses payload validation. Different components cannot jointly certify
opposite endpoints across a gap. Bounded finite position/axis/header guards,
inset affine XZ endpoints and positive raw hemisphere dot endpoints provide
conservative experimental rejection. Local/body scale includes absolute
operation terms to account for cancellation. Invalid/edge cases fall back.
Portable F32 containment of the ACTUAL normalized mask predicate remains OPEN;
passing sampled CPU controls and one actual frame is not its certificate.

The current [WGSL floating-point accuracy rules](https://www.w3.org/TR/WGSL/#floating-point-accuracy)
derive dot accuracy from products/sums and normalization from division by
length. They do not turn unproved margins or one F32 implementation into an
exhaustive portable containment proof. No such proof is claimed here.

`tools/dry-specular-capture.mjs` centralizes immutable framing/admission for
both experiments. Bad framing/metadata rejects before callback invocation;
only Expand source changes, all other metadata/payload remain unchanged.

## Reproduction And Checks

```powershell
node tools/specular-visible-relief-normal.mjs SOURCE.airspc NEW_NORMAL.airspc
node tools/specular-terrain-ownership.mjs SOURCE.airspc NEW_OWNED.airspc
node --test tests/specular-visible-relief-normal.test.mjs tests/specular-terrain-ownership.test.mjs
```

23/23 focused tests passed, zero skips with explicit Naga validator. Independent
Codex Noether reviewed both methods and authored source reversibility/unchanged
helper, strict floor/tie/atlas, selected F32 geometry, capture immutability and
six actual Naga module tests. CPU simulations are not GPU predicate coverage.
Actual eligible-prefix counts were not instrumented in this retained frame.

Original capture `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`;
B `4714a8c35b36f58f1985f152279fe0a7cbe2486b7962d473f32aed90d23e26b6`;
C `f33e5148b6ef0ddb647ede08194e8a0d6bee8b3dccad2e702e1973da4050c3f6`.
Raw local logs `.visible-normal-vulkan-{before,candidate,after}-20261106.log`
and `.terrain-owned-vulkan-{candidate,after}-20261106.log`; large captures and
logs are local research artifacts, not shipped game assets.

## Next Constraint

Existing counters show missed rays dominate marcher work. These selected-hit
shortcuts do not solve it. Before another shader candidate, inspect existing
world/provider extrema and obtain exact active ray inputs; evaluate hierarchical
CONSERVATIVE bounds of the ACTUAL composed field, including parent/fine/point
blend frames and coverage. A raw height min/max table alone is not automatically
a certificate for that field. Preserve masks, full detail and canonical solver
success behavior. No new hierarchy is implemented or accepted by this receipt.
