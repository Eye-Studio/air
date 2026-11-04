# Sampling Error Allowance In LOD Planning

## Scope And Numerical Policy

`engine/terrain/fine-relief-render-lod.mjs:fineReliefLodSamplingBudget` takes an
owned view plus EXPLICIT latitude/longitude input errors in degrees. Both must
be finite, nonnegative and <=1degree. Zero explicitly means comparison at the
already-normalized F32 geographic input, not zero error in world/ray conversion.
Frozen results carry source/parent/asset/geography identities; only the last
configuration is cached, avoiding an unbounded float-key map.

The engineering profile uses `u=2^-23`, `gamma(n)=n*u/(1-n*u)`. Internal angular
allowances are `gamma(32)*180` latitude and `gamma(32)*720` longitude degrees,
plus supplied input errors. Ideal height sensitivity is the trace tangent bound
times its minimum radius. Arithmetic allowance is `gamma(64)*4*maxAbsHeight`
plus the minimum F32 normal magnitude; the total has an outward F64 guard.
Counts32/64 and magnitude factors are conservative POLICY allowances, not a
formal derivation covering every allowed compiler transformation.

WGSL allows either rounding direction, division error up to2.5ULP in its stated
domain, inherited `mix`/`smoothstep` accuracy, reassociation and conditional
fusion. Therefore nearest-F32 experiments alone cannot certify every conforming
implementation. Primary reference: [WGSL15.7](https://www.w3.org/TR/2026/CRD-WGSL-20261026/#floating-point-accuracy).
The model explicitly says `gpuErrorCertified:false`, `runtimeAdmitted:false`,
scope `normalized-f32-geographic-height-sampler`. It excludes direction/atan2,
radial distance, root iteration and world-origin errors. No arbitrary GPU
backend or live root may treat this policy as universal certification.

## Planner Integration

`createFineReliefLodRegion(...,{samplingError:{latitudeErrorDeg,longitudeErrorDeg}})`
opts into a distinct `blended-fine-relief-lod-region-sampling-budget-v1` model.
Omitting it preserves the exact CPU-only model. Input errors are copied before
await. Every coarse cell adds its selected-level sampling allowance to residual
error and expands both height limits. The existing bounded summary planner,
near-plane refusal and canonical fallback are retained, not bypassed.

The fast whole-region frustum envelope uses actual canonical/global extrema
expanded by the maximum allowance across ALL levels, including L0. It cannot
use only the coarsest level's smaller allowance. `context.wholeRange` now takes
priority when explicitly prepared; ordinary raw/CPU-region behavior is unchanged.
Immutable numeric context, per-level allowances and explicit input-error values
are carried through every plan result, separate from geometry source identity.
This compares against canonical ideal CPU geometry, not a subtraction of two
independently uncertain GPU fields. Caller `extraErrorM` remains additional.

## Evidence

Independent Huygens authored five budget tests with7296 synthetic nearest-F32
comparisons (including supplied input perturbations), ownership, required units,
cache/freeze/formulas/proportionality and packet preservation. Coordinator added
three planner tests: ideal-only coarse selection rejected under a tight numeric
budget, far selection retained, immutable pre-await inputs/invalid options, and
a mutant-sensitive whole-frustum case with a larger L0 than coarsest allowance.
Retained29testfiles pass195tests/no skips or TODOs (7765.7928ms observed).

Reproduce actual-source preparation/planning:

```text
node tools/fine-relief-lod-sampling-budget-fixture.mjs <new-report.json>
```

Actual Alps allowances for levels0/1/2/5/10 are approximately
598.27/415.34/340.14/317.68/294.85metres. They are intentionally much wider than
observed errors, not a claim that the scene is displaced that much. In two
2Mm views at an explicit test budget0.9px, ideal-only planning selectsL2 at
0.8104/0.8390px; numeric planning selectsL1 at0.6698/0.6935px. At20Mm both select
L10; near views remain canonical. No game quality default changed.

Previous real-parent Vulkan readback is REUSED, not rerun: exact source, packet
and regenerated shader hashes match for levels0/1/5/10. Their observed maximum
height difference0.0550407m is inside the new policy. L2 has NO corresponding
GPU evidence in this reuse; its receipt is explicitly null. This is validation
against that recorded RTX3060Ti/Vulkan run only, not proof of the broad policy.
The canonical packet remains byte-identical. Tracked report:
`docs/evidence/fine-relief-lod-sampling-budget-alps-20261104.json`.

## Remaining Gates

No shader change, new GPU run, app build, live RHI/default or deployment occurred.
Before first-crossing admission, either establish the complete backend error
contract or retain conservative canonical/unknown fallback where it is absent.
World-to-geographic and radial errors must be included separately; numerical
height allowance does not authorize nearest-root competition, stale publication,
pole/knot normals or temporal transitions. Image and full-frame FPS remain open.
