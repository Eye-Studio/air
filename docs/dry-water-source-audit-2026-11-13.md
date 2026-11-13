# Dry Source And Frame Dependency Audit

Later RHI admission and advancing-clock GPU follow-up:
`solar-history-normal-clock-2026-11-13.md`. The original source-only evidence
below remains separately scoped; it is not itself a runtime measurement.

## Finding

Actual assembled point-pair trace/atmosphere sources retained water waves even
with `primaryWater:false`. That option compacted some continuation graphs but
did not specialize the shared scene intersection or camera water test. A runtime
disabled-water packet therefore did not remove the wave/march dependency graph.
This is source evidence, not proof of the observed NVIDIA compiler bottleneck.

## Opt-In Correction

Shared manifest option `dryWaterSource:true` requires explicit
`primaryWater:false`. It supplies disabled-water source options and removes the
scene water-intersection branch before dependency pruning. `ray-water.js` supplies
false containment/enabled functions, MISS intersection, and a query preserving
INVALID for nonfinite rays before MISS. Geometry, disabled-water transport and
ordinary planet/object queries otherwise retain their source owners.

Default and explicitly enabled/wet factory outputs remain byte-identical to the
unspecialized path. This option is NOT connected to ordinary RHI creation,
settings, native configuration or production deployment yet. Future admission
must certify a disabled uploaded water packet and its generation: absence of
primary water alone does not authorize disabling secondary/underwater queries.

For the audited v4 point-pair profile:

| Stage | Canonical chars | Dry chars |
| --- | ---: | ---: |
| Primary trace | 83279 | 74161 |
| Atmosphere | 61634 | 59109 |

Wave functions are absent in the selected dry stages. Both dry stages pass Naga.
There is no GPU image, compile-duration or FPS acceptance for this new variant.

## Source-Derived Uniform Projection

`engine/render/frame-uniform-read-projection.mjs` unions reads from dependency-
selected actual `traceMain` and pre-history `atmosphereMain`. It supports the
current tightly packed all-vec4f FrameUniforms layout, tracks explicit swizzle
lanes, and keeps all four lanes for whole-vector/dynamic-index accesses.
Packing copies raw U32 bits, including signed zero/NaNs. No runtime branch-based
lane removal is performed.

Whole-frame aliases, unsupported layouts/swizzles and unknown accesses reject.
Scalar local barycentric variables named `u` are masked only inside their brace
scope; struct/vector shadows and references in initializers reject. Independent
review found a for-initializer scope hole; those shadows now reject explicitly,
with an earlier-read/after-loop `consume(u)` regression. This is a conservative
limited source reader, not a general WGSL data-flow/alias analysis.

The dry root union selects 51/124 lanes. Camera, Sun, density, coverage107 and
ray-Y119 remain. Time3, exposure21 and stochastic tick123 are absent only in
this specific dry closure. Canonical water-capable source retains time3 because
waves use it; the projection correctly retains that dependency despite runtime
water inactivity. Caller-owned raster/refit/geometry, actual depth, binding and
scene generations remain mandatory. No runtime history key uses this projection
yet, and no general authorization to omit time/jitter is established.

## Evidence And Next Work

`node tools/audit-dry-water-source.mjs <fresh-output-directory>` produces the
four WGSL modules, read plans, hashes and scoped implementation snapshots.
`docs/evidence/dry-water-source-audit-20261113/source.zip` retains that source-only
audit. Tests independently regenerate dependency plans, authenticate snapshots,
check default/wet stability, unsupported accesses and actual Naga compilation.

Next: explicit dry RHI admission, source-bank-bound projection, unchanged image
comparison and normal-advancing-tick cost at the problematic view/resolution.
Do not reuse old frozen-tick timing as acceptance for these unconnected changes.
