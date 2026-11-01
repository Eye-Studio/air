# Qualified Outward Solar Integration

## Implementation

This continues the positive isolated gate in `outward-components-2026-11-01.md`;
it does NOT repeat that6836-ray/count or ABBA component experiment.

`engine/terrain/outward-components-packet.mjs` snapshots and validates a v3,
parent1 publication at generation preparation only. It verifies actual point
min/max and nearest-f32 neighbor maxima, canonical frame/grid/local domain,
radius, global poles/envelope and the recomputed parent bound. Four independent
adversarial tests show why the older schema check alone was insufficient.
`relief-bound-contract.mjs` now shares the SAME coarse/fine bound arithmetic
between the producer and qualifier; independent legacy-formula tests preserve
packet bytes. No second fork of parent slope math and no per-frame sample scan.
Actual captured513point+602fine packet qualifies in one54.6ms observation;
that is preparation CPU cost, not a frame-time or cold-load guarantee.

The shader additionally checks its point anchor radius and live body/anchor/up
alignment before trusting the frame. The2m link allowance and other numerical
margins remain empirical, not a portable continuous IEEE proof. Unsupported
radius/source/frame/direction/domain/tolerance cases retain the original loop.

The shared transform supports FULL and SINGLE-POINT-v3 Solar source closures
with separate exact root/header/parent/sample/field/trace pins. For a pruned
single-point closure it restores only the two audited tiny parent/frame wrappers.
It does not loosen the existing cohort/directional builders' pins. The graph
adapter changes ONLY `specular-solar-lighting.wgsl`, retains manifest identity,
all layouts, bindings, stage order and the other files. Four complete candidate
Solar variants (full/single x line-lightOFF/ON) passed actual Naga validation.

## Host And Lifetime

The new `outward-components` variant uses existing PRIVATE Solar comparison UI:
exact loopback +`framePerf=1&solarSkyCompare=1&solarSkyVariant=outward-components`.
No ordinary default or native gameplay admission is changed.

Browser modules register the shared pure shader and packet qualifier. RHI
qualification runs only for that private request. It copies the exact upload
snapshot, qualifies it, then couples permission to GPU buffer/source/both-eye
commit or rollback. Source staging alone cannot grant permission. A direct
upload likewise qualifies the exact owned snapshot. Immutable frame metadata
continues to be protected by the existing scene-buffer rebase contract; anchor
xyz may move, with the shader's live body-link check as an additional guard.

The pipeline owner permits this variant only for qualified clear dry full or
single-v3 banks. Qualification revocation returns canonical timing/pipelines
and no comparison runtime, including while candidate compilation is pending.
Restored valid data may reuse its bank's cached candidate. V4/pair/overview,
wet/cloud banks and unqualified data never select it. Other comparison variants
retain their old full-only constraints. Presentation stays canonical until an
explicit QA mode selection; no normal shader map is overwritten.

## Checks And Open Gates

Focused qualifier/producer17PASS; coordinator transaction/graph26PASS; independent
review caught missing scalar-field/trace pins, now added with drift controls.
The initial broad run3062tests had two failures: a source-extracted transaction
fixture needed the real new outer owner, and the standalone relief QA stager
omitted the new transitive bound module. Both were repaired without weakening
assertions. Final bounded suite3062tests/3032PASS/30skip/0fail/86.242s.
Build/native/runtime observations remain separate below.

Do not infer full-scene HDR/performance, moving/stereo acceptance, native host
parity or production delivery from those source checks. Public remains1b5f3774
until an accepted release is explicitly promoted. Original full goal ACTIVE.
