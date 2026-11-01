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

## Actual Whole-Scene Gate: No Useful Speedup

Clean revision861f44b3 built in118.7s; offline native check passed in7.89s
(52 existing warnings). Native gameplay was not executed. Existing Chrome3
tab1570325110 used trusted localhost4173, single-point-v3/clear,788x559,FOV70,
actual point/fine input SHA7cf7e0d0ed6c9b82ef73c77ff1d88b7a1076e7a178b519aae9c96d5fb8921084.
The extra complete Solar pipeline compiled successfully. Required initial scene
startup117.897s/core32.883s; candidate creation has no separately retained timer.
These uncontrolled-cache observations do not establish a startup improvement.

Same-frame complete Specular HDR comparisons were bit-exact in all1,321,476 RGB
components at default pose(serial167), yaw+15deg(serial320), and yaw+15deg plus
5m up(serial393). All440492pixels had finiteRGBA. These three discrete views
are not continuous movement/stereo/global quality acceptance.

After resetting the camera, canonical aerial field was enabled in every arm
(coverage.8125). Each arm submitted240frames/retained120GPU timestamp samples.

| Selection | Whole GPU Median ms | p95 ms | Specular Group Median ms |
| --- | --- | --- | --- |
| Candidate |40.960000|42.342810|20.905984|
| Canonical |40.632320|42.083942|21.037056|
| Candidate reverse |40.828928|42.860544|20.840448|

All selectionStable=true, actual bank/source and tracked uniforms/revision7
stable, no truncated timestamps. WorkloadCertified=false: textures/light/rigid/
character refits were not fully fingerprinted. This is bounded GPU-submission
cost, NOT foreground/browser FPS. The candidate does not improve whole-frame
cost; **cost gate rejected, no ordinary/default/native/public promotion**.
Do not repeat this unchanged C/R/C or cite the isolated7.41x Sun gain as a game
speedup. No source evidence establishes that the new body-link guard never
admits; origin-space mismatch is unproven, not the assigned failure cause.

Scene exited through Menu. Observer recorded dispose/disposed,current=null,
publication disposed=true,errors[]. Evidence is under
`docs/evidence/outward-solar-host-2026-11-01/`: raw three HDR comparisons, three
bursts, active/retired observers and retirement screenshot. Public1b5f unchanged.
Correction after independent history review: cooperative secondary-sky already
exists. Its four-ray combined/split designs failed D3D12 E_OUTOFMEMORY and split
Vulkan NVVM/device loss in ROOT docs/agent-status-history-2026-10-28.md. The old
split receipt's proposed NEXT action was stale; do NOT reimplement/retry it.
The existing dirty ROOT one-ray16lane segment+resolve successor was then frozen
and tested: its segment ALSO fails Vulkan NVVM3/parent device lost. That route
is now CLOSED too; see the superseding secondary-sky receipt, no packing retry.
