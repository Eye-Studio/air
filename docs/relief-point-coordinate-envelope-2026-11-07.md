# Rounded Point Coordinate Envelopes

## Method And Scope

This continues the position-expression error gate, not the production FPS gate.
The implementation remains in tools/; no runtime shader, scene, setting or
production culling changes. No GPU or browser was launched in this milestone.

tools/relief-f32-ops.mjs encloses directed F32 add/subtract/multiply, optional
subnormal flushing, dot-product orderings/contractions, division and inherited
sqrt accuracy. Inverse-square-root brackets use exact BigInt dyadic comparisons;
Math.sqrt is only a seed, with a deterministic binary-search fallback.

tools/relief-atan2-envelope.mjs constructs real angles without host atan/atan2:
a 32-term alternating series on reduced arguments, an explicit remainder and
atan(1/2)+atan(1/3)=pi/4. It then applies the dated
[WGSL floating-point accuracy contract](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy).
The atan2 allowance is 4096 ULP in its specified domain. Axis-crossing or
subnormal y arguments remain unsupported, rather than receiving an empirical
small epsilon. Positive-x projection is the only implemented angular domain.

tools/relief-point-coordinate-envelope.mjs follows pointHeightCoordinate's
operation tree: subtract anchor, frame dots, horizontal branch, curvature
correction, two angles, grid scale/offset. It accepts owned F32 frames/frozen
snapshots and ordered F32 position boxes; returns immutable coordinate bounds
or explicit unresolved reasons. Unsupported intermediate domains fail closed.
All mapping/field/portable/rejection/performance certificate flags stay false.
Arbitrary reassociation across the whole shader is NOT covered. The prior
correlated radial support must still be retained for eventual field clearance.

## Actual CPU Replay

tools/probe-relief-point-coordinate-envelope.mjs consumed the pinned retained
position-envelope report and complete field bytes from earlier GPU work. It
did not observe new GPU coordinates. The captured field is version 3 with an
actor point source and NO camera point source; no camera coverage is claimed.

| Input | Total | Operation Tree Supported | Unresolved | Maximum Coordinate Width |
| --- | ---: | ---: | ---: | ---: |
| Selected point boxes | 5334 | 5334 | 0 | 6.306640625 cells |
| Whole leaf boxes | 1136 | 1121 | 15 | 4814.5341796875 cells |

The fifteen unresolved leaves cross the atan2 normal/one-sign y domain.
Large intervals are retained, not clipped into narrow source rectangles.
This changes the next action: the old F64-only source bounds cannot simply be
reused as GPU clearance. Rounded source support must include these wider
ranges, and unresolved angular cases must retain fallback work. A supported
coordinate envelope does NOT mean an intersecting ray is clear.

Evidence: docs/evidence/relief-point-coordinate-envelope-20261107/report.json.gz.
Raw bytes 2579636; SHA-256
31196b0d6e5b32927337dbd47a6f3b897b53355135b108d10f34cb71b54fb470.
Actor frame SHA-256
2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22.
Source pins and exact prior-input hashes are retained in the report/tests.

Reproduce with:

```text
node tools/probe-relief-point-coordinate-envelope.mjs FRESH_OUTPUT.json
node --test tests/relief-f32-ops.test.mjs tests/relief-atan2-envelope.test.mjs tests/relief-point-coordinate-envelope.test.mjs tests/relief-point-coordinate-envelope-readback.test.mjs
```

Independent tests use exact dyadic arithmetic and a separate 64-term BigInt
rational atan oracle. Nearest-evaluation projection samples and dense host
atan comparisons are supplemental regression checks, not universal proofs.
Retained replay tests check hashes, complete row accounting, widths and selected
source-derived bounds, including every unresolved leaf. One reused Codex worker
implemented primitive tests and independently reviewed/tested the angle helper;
coordinator implemented projection, replay and integration. No paid Cursor retry.

Verification result: 24 focused tests pass. Expanded relief/height/point-grid
selection runs 752 tests: 712 pass, 34 fail, 6 explicitly skip. All failures are
the older source-pinned specular-relief counters/nearest/queue/visible-normal
experiments rejecting current Expand source hashes. Their files, production
shader tree and tests/helpers have no diff against HEAD; this milestone does
not refresh those audit pins or treat that expanded run as green. The full log
is retained alongside report.json.gz as expanded-tests.log.gz. Ordinary pass
assembly succeeds; it is not GPU compilation or runtime validation.

Next: actual canonical WGSL coordinate observations, then rounded interpolation,
blend/mask and source-support composition before any shared GPU hierarchy or
whole-pass performance acceptance. No browser/native/Metal visual acceptance,
FPS improvement, production deployment or full-goal completion is claimed.
