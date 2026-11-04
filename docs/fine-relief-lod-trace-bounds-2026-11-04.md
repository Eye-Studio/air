# Data-Derived Render LOD Trace Bounds

## Implementation

`engine/terrain/fine-relief-render-lod.mjs:fineReliefLodTraceBounds(render)`
accepts only owned render views and caches one frozen result per view. Shared
source metadata caches the parent header and a bounded geographic height-range
query, not duplicate parent/fine arrays. Canonical source/contact packets and
the disabled v5 sampling packet remain unchanged.

Height limits are the union of actual selected-level fine extrema and the
WHOLE global parent's extrema, with F64 engineering padding. Remote parent
valleys/peaks therefore remain in the radial domain. Let `ri=R+minimumHeight`.
The parent tangent slope is recovered from its existing guarded header L and
rescaled from the parent inner radius to `ri`; omitting that rescale is not
valid when fine valleys lower the domain. Fine bilinear per-axis differences
are converted using `60*(width-1)/601` cells/degree, degrees/radian and the
minimum cosine on the actual 10-degree support, then divided by `ri`.

The blend product term is bounded by the largest fine/parent height contrast
times `3*(180/pi)*hypot(sec(maxLatitude),1)/ri`. Parent contrast uses the CLOSED
fine support's verified global support-texel range, not unrelated remote peaks.
The existing 4096-support budget falls back to global extrema if needed.
Total tangent bound is `max(parentSlope,fineSlope)+blendSlope`; radial-field
gradient bound is `hypot(1,totalTangentSlope)`, with engineering padding.

`fieldLipschitzF32UpperBound` is the least F32 number no smaller than that
padded scalar. THIS DOES NOT certify the complete F32 GPU field: coordinate,
sampler, radial distance and transcendental errors still need separate budgets.
The result explicitly carries `gpuErrorCertified:false`, `runtimeAdmitted:false`
and `globalEuclideanLipschitzCertified:false`. Its domain is ray segments staying
at radius >=ri. A gradient bound on this nonconvex outside-ball domain is not a
blanket Euclidean Lipschitz statement for endpoint pairs through the inner ball.
No bound is written into a live trace packet or inherited from the canonical
fine field. This is ideal radial geometry preparation, not a new root solver.

## Verification

Independent Bohr authored six tests in
`tests/fine-relief-lod-trace-bounds.test.mjs`. Synthetic602fields exercise levels
0/1/5/10, 25104 finite-difference positions, all blend bands, dateline/polar
windows, whole-parent remote extrema, mixed-inner rescaling, product-rule
necessity, ownership/cache/freeze, unchanged canonical bytes and minimal F32
roundup in both rounding directions. The independent oracle snapshots immutable
asset heights once, avoiding a large defensive array copy on every query.
The retained27file suite passes187tests/no skips or TODOs (6382.6735ms observed).

The legacy canonical source retains a parent component normalized at its own
inner radius. Tests demonstrate the component difference on a lowered fine
domain; this does NOT prove the existing canonical TOTAL bound is insufficient.
No unrelated legacy trace change is justified by that observation alone.

Reproduce the actual-source audit:

```text
node tools/fine-relief-lod-trace-bound-fixture.mjs <new-report.json>
```

Actual ETOPO/global Alps source: 40901 positions per level, 163604 total. All
sampled heights and finite-difference physical-radian gradients are enclosed.
Actual field bounds for L0/L1/L5/L10 are approximately
1.860423/1.478398/1.301275/1.263793. The local parent query inspects3844support
texels. These scalar changes are NOT root iteration counts or frame speedups.
Canonical packet SHA before/after remains
7360b98eec7e427f386068ecc49e114c4cfc7cccb6a37557fa5f8e742c7bc3c9.
Tracked report: `docs/evidence/fine-relief-lod-trace-bounds-alps-20261104.json`.
Finite sampling is evidence, not a formal interval proof over every point.

## Remaining Gates

No GPU compile/run, browser/native image, game default/RHI or deploy change is
claimed here; only CPU preparation changed. Next geographic F32 uncertainty
and first-crossing/competition validation on the actual coarse field, preserving
canonical fallback, actor/Jolt and point/dual windows. Live publication must be
generation/context-owned. Actual moving-view image, temporal transition, normals
at knots/poles and full-frame performance remain open. Do not repeat closed old
root optimizations as if this were a new admission for them.
