# Source Hierarchies And Composed Interval Prototype

## Implemented Scope

Three QA-only modules now connect immutable source min/max indexes to the
complete height composition. They are NOT imported by the game, GPU packet
producer, shader bank or native renderer. No ray is rejected by this work yet.

- `tools/height-grid-hierarchy.mjs`: copied f32 sample grids, blocked leaves
  (default8x8), dyadic parent min/max levels, bounded support-rectangle queries,
  periodic ERP longitude, explicit pole samples and point-grid unknown coverage.
- `tools/composed-height-interval.mjs`: outward REAL/F64 interval arithmetic
  and outward f32 endpoints for v1/v2 parent, v3 actor blend and v4 additive
  camera-minus-parent term. Mix preserves its OWN weight/complement correlation;
  actor/camera exclusivity is never inferred.
- `tools/captured-height-hierarchies.mjs`: validated logical v3/v4 parent-v1
  packet snapshots, independent source indexes for coarse/fine/actor/camera,
  immutable frames, captured-byte identities and `composeCapturedSupport`.

The composition operator requires explicit source-grid rectangles AND weight
intervals. Unknown nonperiodic support returns null, not invented zero height.
Full-range budget fallback returns whole-source extrema. Input weights are
validated by the one composition implementation before source queries. Outputs
carry the immutable logical packet SHA and source-range results. Forged/cloned
snapshot objects are not accepted as owned snapshots.

This proves source-support/math behavior, conditional on correct supplied
supports. It does NOT prove geographic/projected support, pixel rounding,
radial domains, frame/body agreement or WGSL arithmetic. Outputs explicitly
retain `mappingCertificate:false`, `portableWgslCertificate:false`,
`published:false`. Parent-v2 camera-fine packet cohorts are not decoded by this
snapshot tool; they remain unchanged, not dropped from the engine.

## Actual Captured Data

```powershell
node tools/captured-height-hierarchies.mjs C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc
node --test tests/captured-height-hierarchies.test.mjs tests/height-grid-hierarchy.test.mjs tests/composed-height-interval.test.mjs
```

Actual original217 capture SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Captured binding18 allocation SHA:
`1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b`.
Logical field SHA (explicit little-endian f32 encoding):
`70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d`.
Version3, logical2,958,429 floats; GPU allocation5,158,961 floats. Allocation
padding is neither a height source nor free index storage. Logical packet
schema is checked after deriving exact descriptor/payload end; ignored tail
values are not silently changed or treated as another descriptor.

| Source | Grid | Index Nodes | Index Bytes | Actual Source Extrema M |
| --- | --- | ---: | ---: | --- |
| Coarse | 2160x1080 | 48742 | 389936 | -10082.0205078125 .. 6258.6552734375 |
| Fine | 602x602 | 7720 | 61760 | 118.9590682983 .. 1646.1114501953 |
| Actor Point | 513x513 | 5723 | 45784 | 338.5746459961 .. 366.5894165039 |

Combined index497,480 bytes, source samples11,833,492 bytes. This is NOT total
RAM use: the QA constructor intentionally copies input/logical/source arrays.
Observed whole capture decode/hash/prepare wall307ms is not a render benchmark
or a per-frame budget. No GPU upload format or serialized node ABI exists yet.

## Invariants And Verification

20 focused tests pass: exact dense extrema for odd grids, partial blocks,
bilinear halos, wrap/seam/poles, work accounting and whole-source fallback;
immutable sample/frame snapshots; malformed/sparse/nonfinite input; actual
producer v3/v4 packet admission and strict logical/source extent; composition
endpoint/interior controls, nonconvex v4 examples, zero gates and f32 rounding.
The coarse/fine/point index was also constructed from the actual capture above.
No mapped world-ray domain has been tested or certified by this milestone.

Independent Codex Halley implemented/reviewed the composition and tightened
mix bounds without assuming camera exclusivity. It also checked grid queries
against 4,800 extra dense periodic comparisons and identified two fixed issues:
sparse pole arrays bypassed `.every`, and a rounded F64 interpolation could
exceed exact source extrema by one double ULP on a constant f32 grid.

Raw `minimum/maximum` remain EXACT source extrema. Separate `sampleF64Bounds`
add an outward guard for this module's bounded add/multiply interpolation;
they are not GPU or trig error bounds. The constant-grid overshoot is retained
as a regression test instead of pretending those two quantities are identical.
Final snapshot review also identified partial captured buffers being labeled as
complete allocations. The reader now requires descriptor size equal to captured
byte length; a regression rejects partial coverage. Actual fine-parent producer
fixture coverage was added. The review's extra dense comparisons were ad hoc;
the discovered issues and their regressions are retained in the tracked tests.
Invalid packets, unknown parent cohorts or missing support are not promoted
into a publication certificate.

## Next Integration Boundary

Sources and constraints: `docs/composed-relief-interval-audit-2026-11-06.md`;
exact ray workload: `docs/exact-relief-rays-2026-11-06.md`. A world-domain mapper
must enclose actual ERP/point support and weights across an ENTIRE ray/node
segment, including seams, poles, v4 moat and source migration, before any ray
skip. Preserve independent replacement-patch DDA and first-root masking.

Cache immutable sample indexes by source generation; origin rebasing should
update transform/support identity, not rebuild every source pyramid per frame.
Bind actual body/radius/frame and GPU publication generation. Do not append to
allocation padding or add an unbudgeted ninth storage binding. Existing world
transactions/resource contracts must own any eventual packing/upload.

A potentially cheaper first GPU leaf boundary already exists:
`globalReliefPointLocalTrace` gathers 4x4 rows AND their `heights` extrema inside
a bounded local domain. Reusing that ceiling for a PROVEN empty domain is
different from the CLOSED059b5bee negative-derivative bracket refiner (git-show
receipt reviewed this turn): that method sought roots and added field queries.
Do not repeat it or disguise an empty-domain proof as a fake small Lipschitz
rate. Any new mode needs explicit root-loop semantics, complete-composition
admission, numeric/world-domain checks, controlled GPU false-negative tests
and full image/cost gates. No such shader mode was implemented here.

No engine/default shader, visuals, physics, GPU timing, FPS, native/browser
parity or deployment acceptance is claimed. Full original goal remains open.
