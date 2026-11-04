# Expand 32-Thread Workgroup: Fixed Gate

Materially different from rejected entry loads/per-root caching/fission: change
ONLY the captured Expand entry annotation8x8->8x4. Adjust ONLY Expand's per-tile
dispatch to ceil(width/8),ceil(height/4), retaining every global pixel exactly
once. No ray count, field, root, geometry, lighting, record ABI or formula change.
This is a scheduling/occupancy hypothesis, not a proven register/driver cause.
The searched current decision ledger/history/cost receipts had no same trial.

Pure captured-source transform: `rhi/specular-expand-workgroup.mjs`. Exact entry
shape/pinned real-source hashes; double/foreign/multiple entries reject. Worker
CPU coverage tests include256x256,20x47 and1x1 including partial groups. Coordinator
owns actual GPU acceptance and the owner's per-stage declaration/device-limit
validation. No production graph or native source factory is changed by this test.

## Measurement Conditions Declared Before Cost

New GPU-resident restore mode uploads immutable frame217 once, makes owned GPU
canonical copies of EVERY input/mip/layer/buffer, and restores all bytes via GPU
copies before each run. Poison and deliberate litColor mutation are GPU copies
ordered after restoration and before dispatch. This removes repeated434MB CPU
streaming between samples while preserving the complete reset contract. Both
reference and candidate use EXACT SAME buffers/textures/layouts/groups/device.
Extra GPU memory and copies belong only to this explicit diagnostic owner, not
the game. Do not compare these timings with the previous CPU-upload setup.

Timer brackets only the original grouped compute pass; restore/poison/readback
are outside. Protocol unchanged:2excluded warmup blocks,16alternating AB/BA
blocks,4samples per arm per block,64measured intervals each. EVERY144warmup/
measured full output must be bit-exact against captured browser fxTemp, with
positive timestamps/no GPU errors. Fixed component cost acceptance: conventional
even median at least5% lower AND Type7 interpolated p95 no worse. No parameter
sweep/rescue after outcome. Component success alone does not prove whole-game
FPS, other backends/devices or production integration; those remain separate.

## Actual Outcome: Closed / Cost Gate Rejected

ReusedChrome4/tab1570324723 +HTTPS16564 exclusive
`/tests/specular-workgroup32-20261104-v1/tests/specular-browser-replay.html?real=1`.
Canonical GPU restore produced two initial bit-exact reference outputs. Original
pipelines were observed ready in25.1/18.6/27.5/54.1/2.7ms; changed Expand5913.8ms.
Warm/cold creation conditions differ; these are not a compilation speedup claim.

ALL144warmup/measured outputs bit-exact,253723392half-word comparisons, no GPU
errors.64measured intervals each, Type7median28.704768ms BOTH; reference
p9548.9095168/candidate47.497216ms. Median gain0%, fixed5%gate FAIL. Durations
still vary23..56ms; GPU-resident restore is not proof of stable clocks or a
performance improvement over the old streaming harness. Do not compare the two
harnesses' absolute times as a shader gain. CLOSED/COST_REJECT; no workgroup-size
sweep/changed-shape/cold retry without materially new hardware evidence.

`docs/evidence/specular-workgroup32-samples-20261104.json` retains128durations,
block ownership, computed summary and live/final source hashes. Final owner adds
review fixes (missing changed-workgroup metadata rejection and early ownership
of the poison texture on an allocation failure); livev1 supplied valid metadata
and initialized successfully, so those failure paths are unit-tested separately.
Tests additionally record every mip/layer copy address in both directions; this
is command coverage, not a mocked shader or image-quality proof.

Actual GPU-only litColor mutation causes3mismatches/maxabsolute0.583984375; two
subsequent normal outputs exact again. Close replay visibly finishes. Original
Downloads capture is retained; private staged duplicate is removed after close.
No production WGSL/graph/default/public promotion. A direct Vulkan executable-
statistics successor is documented separately; it is not a rescue of this trial.
