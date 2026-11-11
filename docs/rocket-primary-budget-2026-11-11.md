# Primary Terrain Budget Exhaustion

## Actual Invocation Counts

QA-only counter code in tools/helpers/primary-terrain-counters.mjs preserves
root arithmetic and stores steps/retries in unused primary UV.zw channels.
Raw half-float readbacks reject noninteger/negative/overflow values; no atomic
aggregation or new production binding. All five final images (rigid on/off and
three directions) match the earlier uninstrumented capture byte-for-byte.
Instrumented timings explicitly cannot qualify ordinary performance verifiers.

| View | Mean Steps / Pixel | Maximum | Pixels >=100 Steps | At1024 Limit |
| --- | --- | --- | --- | --- |
| Ground | 6.733740 | 10 | 0 | 0 |
| Horizon | 46.504938 | 1024 | 12178 | 931 |
| Sky | 8.253546 | 12 | 0 | 0 |

512x320 rays, actual selected production RHI/v3 field/mesh/atlas. Owner3392
exit0,149.317s. This diagnoses a frozen workload, not the user's333ms browser
frame. GPU/texture diagnostics empty. Counts are actual per-invocation work,
not an estimate inferred from shader source or instrumented elapsed time.

## Existing Directional Bound At A New Caller

Isolated branch codex/rocket-primary-parent-bounds, source0fe1cc2d2, main base
a6a4c2c6e. The opt-in/default-OFF primaryParentDirectionalBounds option reuses
the EXACT existing parent ERP transform before pruning/specialization/fusion.
All non-trace generated modules stay byte-identical. Clear dry world/global
single-point-v3 only. Incompatible cloud/source transitions currently reject:
this experimental lifecycle is NOT ready for automatic public activation.
Native activation unchanged; no native/Metal parity claim.

54source/host tests pass,2optional local validators skipped; coordinator then
validates8actual pruned/unpruned,fused/unfused,ON/OFF modules with Naga.
Actual same-device ABBAAB full RHI:84measured frames per variant/direction,
12warm+28measured per cohort. Owner8124 exit0,185.653s. No measured allocation
or image uploads; errors empty. Only one new actual trace module is compiled.

| View | Baseline GPU Median / P95 | Candidate GPU Median / P95 |
| --- | --- | --- |
| Ground | 3.604480 / 3.604480 ms | 3.604480 / 3.670016 ms |
| Horizon | 7.274496 / 7.471104 ms | 6.160384 / 6.422528 ms |
| Sky | 2.162688 / 2.162688 ms | 2.097152 / 2.162688 ms |

Horizon primary trace4.718592->3.670016ms. Fixed performance gates pass, but
the original exact-image gate FAILS:5593display pixels change, maximum70levels,
within rows322..333. Down/sky exact. Repeated same-variant views are exact.
Do not silently relax that gate or call the candidate visually qualified.
Historical module-record `bytes` logged JS UTF16 length, not UTF8 bytes; source
SHA256 remains authoritative. Future records distinguish both lengths.

## Larger-Budget Scalar Control

tools/rocket-primary-root-audit-gpu.mjs extracts the actual saved primary camera,
root and height functions. One GPU producer writes identical rays used by both
query modules. It repacks captured JSON through the production uniform writer;
these are NOT previously captured UBO bytes. Only a20-row horizon strip
(10240rays, rows156..175) is checked. Relief bytes match the full-frame capture.

Initial owner28188 exit0,6.740s; extended reference owner28380 exit0,9.110s.
The reference uses original scalar equations with32768 QA steps, NOT a new
production budget. All functions are retained verbatim except counted loop
side effects and that one reference ceiling. GPU validation/errors are clean.

| Solver | Hits | Limit Exhaustions | Misses Versus Completed Scalar Control |
| --- | --- | --- | --- |
| Original1024 | 6652 | 931 | 516 |
| Directional1024 | 7164 | 4 | 4 |
| Original32768 QA | 7168 | 0 | 0 |

Every old successful root distance equals the completed scalar control. The
candidate produces no extra hit where that control misses, and all candidate
field residuals are within the canonical band (max0.049987793m). Candidate and
control distances can differ10.275391m along grazing rays: this is not an
analytic exact-first-zero proof. Four production-budget misses remain, so the
new physical-reference gate also FAILS. No source activation/deployment follows.

The confirmed bug is incomplete work returned as miss in
global-relief.js::intersectGlobalReliefDistance. Next separate completion status
from actual miss and retain bounded continuation for rare exhausted primary
rays, rather than reducing detail or blindly increasing every ray's budget.
Preserve root equations, nearest-surface semantics, per-view/origin/source
ownership and negative controls. The detailed-field and browser3FPS goals remain
OPEN; this is not whole-game/platform acceptance.

## Retained Evidence

All archives in docs/evidence/ reference the authenticated earlier local-query
blob store instead of duplicating terrain. Source hashes, actual WGSL, raw
readbacks, PNGs, owner logs and failed derived gates are retained:

- rocket-terrain-counters-20261111/captures.json.gz:311453B,SHA256 fd2fcc200f297d4454ff158e6d7b3b04915ca0708d4227702e67bae1ea9b4844.
- rocket-primary-parent-paired-20261111/captures.json.gz:796358B,SHA256 d53dfaa674e730931506e0a2fac10f77ee0a726fea2e3aff965c637337b8a2be.
- rocket-primary-root-audit-20261111/captures.json.gz:1178194B,SHA256 fc9a2eb4ca612e85eae3723a65520e6b0acf9f051a71f873e7b6362187f399b1.

14focused counter/protocol/actual-capture/reference tests pass. Source assembly,
Naga, actual execution, physical reference, image parity and performance remain
separate gates. A setup attempt failed before spawning a child (wrong owner
deadline argument); it was corrected before the two owned numeric runs above.
