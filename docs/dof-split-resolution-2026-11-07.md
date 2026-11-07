# Source-Coherent Split Resolution DOF

## Implementation

`shaders/webgpu/ray-dof-split.js` keeps individual full-resolution source colors
and signed f32 CoCs from the coherent prefilter. Source energy is partitioned
with smoothstep(4,8,radius): the fine branch receives its complement, the coarse
branch receives the weight itself. Classification is per SOURCE, not receiver
depth or maximum neighboring CoC. Both branches retain near/far separation.

Fine gather produces half-resolution layers and evaluates source radii below8
full-resolution pixels. Large gather produces quarter-resolution layers using
the same analytic disc/pixel-area integral, in scaled coordinates. Densities
.25 and .0625 account for output pixel areas. Linear reconstruction adds coarse
layers to fine layers before the unchanged optical composite. Coarse filtering
adds variance: it is an explicit approximation, not exact coherent parity.

Small and large gathers are separate dense dispatches. An initial sparse-even
branch inside the half-resolution dispatch retained wave work and was discarded.
`rhi/webgpu-dof-owner.mjs` shares lifecycle/compile admission/fences with existing
paths; optional `split` requires coherent sources. Two half and two quarter
temporary textures add16*(halfArea+quarterArea) bytes (2.49MiB at960x544).
Four storage outputs per pass remain sufficient; no new device feature.

Browser QA query `?layeredDof=split` selects the new chain plus reactive history.
Default and older queries are unchanged. Status now checks the actual reactive
output bank, rather than reporting readiness of the unused nonreactive bank.
`native/tools/assemble-shaders.mjs` exports all three shared modules; build.rs
Naga-validates exact entries/Frame48/bindings. Native runtime is not activated.

## Evidence

`docs/evidence/dof-split-extended-20261107/` retains1280 actual GPU controls:
16 full-pixel phases, near/far, same/mixed neighbors, ten radii including .5002,
the4..8 transition and24. Independent receipts decode packet mass/centroids,
variance budgets and neighbor invariance. Small radius2 retains its fine
footprint; faint HDR coverage survives. All32 radius5.99/6.01 phase pairs have
normalized L1 below .02. All32 radius24 near/far phase cases pass filled-disc
checks: no dark interior, density within20% and center/interior ratio>.8.
These quality bounds are not general scene/occlusion acceptance.

`docs/evidence/dof-split-history-20261107/` runs actual current owner, final
eligibility and production post: current/vacated halos reject stale history,
safe background still accumulates, raw HDR/fractional alpha remain unchanged.
`docs/evidence/dof-split-odd-owner-20261107/` covers active coarse blur in63/65
eyes, inactive-view poison, no color leakage and finite output/alpha. It does
NOT claim equality with a separately executed split chain. Default current
owner replay remains byte-exact in `dof-owner-default-after-split-20261107/`.
All receipts have zero GPU validation errors and no disposed retained bytes.

## Paired Cost

`docs/evidence/dof-split-paired-20261107/` executes one-device coherent/split/
coherent, fixed32 warmup and12 measured frames per cohort, same960x544 inputs.
Median8.749056 ->4.063232 ->8.814592ms; control drift0.7463%, speed gate passes.
p959.043968/4.390912/9.895936ms. Control images are byte-exact before/after.
Split versus control HDR mean absolute difference .000907587; max .08984375.
Image equivalence is NOT accepted. Intervals exclude reactive masks/motion
metadata and are not game FPS, nor proof of the complete100FPS goal.

`tools/dof-final-chain-gpu.mjs ... paired split` reproduces the ordered test;
raw GPU timestamps and declared warmups are retained. No reheating retries or
mode-based speed rankings are needed. The older independent mode cost cohort
had drift and is not used for this speed claim.
The retained report's legacy top-level costScope/batchTiming.reason strings
predate the paired metadata correction; authoritative pairedTiming and raw rows
describe32+12 frames and actual timestamp availability. Replay labels are now
corrected without rerunning unchanged GPU work or rewriting the original receipt.

## Remaining Acceptance

All three selectors still execute one deterministic candidate; true method/UI
policy remains open. Ordinary moving-game images, depth discontinuities/hidden
backgrounds, isolated-source border energy, total frame budget, mobile/native
runtime and asymmetric XR remain open. No default or public activation. Next
verify ordinary scene/motion and the complete optical budget before promotion;
do not replace the exact source-radius tests with only attractive screenshots.
Full Earth/terrain/water/platform/store/forest/lighting requirements remain active.

## Host Checks

Web build passes196.8s; Cargo/Naga passes12.76s. Focused DOF149/149 pass;
full Node4559pass/39skip/0fail. New receipts independently authenticate retained
raw data and source hashes rather than trusting report booleans. Independent
read-only integration review found no blocking resource/route/export defect.
The final replay-report label correction affects no shader or GPU execution.
