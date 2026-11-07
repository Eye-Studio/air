# Primary Orientation Batch

## Fixed Scope Before Hardware Execution

Literal Primary cfd6712d over currentbedb remains unchanged. One GPU submission
contains omission, eight original-view draws, eight horizon draws and eight
restored-original draws. One map/readback follows ALL work. No CPU image hashes,
readbacks or host uploads occur between draws: poison and uniform updates are
encoded GPU buffer copies. This is a new measurement method, not a warmup retry.

Only xyz forward/right/up at288/304/320 may change in the exact496B uniform.
The shared31vec4f WGSL header owns those offsets, not an untracked generated
native ABI file. w, position, FOV, coverage, source residency and world/RTE frame
stay exact. New basis is orthonormal, upright, heading-preserving and tangent to
normalize(cameraPosition-bodyCenter). Assuming world Y is up would be wrong.

Original/after SHA7285741b...; horizon SHA19da4f72.... Position remains[0,0,0]
in retained RTE. Recorded radial height370m is NOT certified terrain clearance.
No lower-eye position is invented: this compares pitch at the SAME position,
not a faithful reproduction of the user's ground camera. Angle/history bytes
stay unchanged because isolated Primary uses explicit axes, not temporal effects.

Require omitted outputs fully nonfinite, all real outputs finite, exact eight
repeats per view, A-after identical to A-before, B different from A. Preserve
all24 native intervals/period. Discard TWO initial draws per view only for
descriptive medians. Fixed comparison gate: all24measurable, <=5% before/after
control drift AND <=5% split-median drift in each six-sample view window. Failure
retains data; no draw-count, warmup, clock or acceptance-threshold sweep.

Batch readback is bounded against adapter maxBufferSize (~450MB for25 padded
four-target packets plus50timestamps). Only three final raw view sets are saved
(~53MB). Existing hidden6GiB/120s/4GiB-free/256MiB-output Job; one GPU job at a
time, no driver/TDR/security/counter-policy change. No FPS conversion or game
quality/platform admission follows. Full original goal remains open.

## Implementation

`tools/retained-primary-camera.mjs` constructs F64 axes then patches F32 words.
`tools/retained-primary-batch-plan.mjs` uses the existing attested capture reader
for only the496B uniform part; no433MB modified capture copy. Native
`primary-replay --batch CAMERA_PLAN` admits camera bytes before device creation.
`primary-replay/batch.rs` owns immutable camera/poison staging, one encoder/
submission/map and post-completion decoding. Separate-submit mode remains;
previous measurements are not relabeled as a live/ordinary frame.

## Actual Qualified Baseline

Owned child34400 exits0/13.358s, no caps/errors/cleanup failure. Vulkan3060Ti,
one submission/map,25passes. All24actual outputs finite, eight exact repeats
per view, restored A exact to initial A and to the prior native Primary image.
Horizon output is different and retained as raw planes/albedo-only preview.

Medians A/H/A:0.805760/6.055040/0.806720ms. Within-view drift0.0954%/1.8096%/
1.0227%; A-control drift0.1191%. All fixed timing gates pass. In THIS controlled
same-position workload, horizon costs7.506..7.515x the original downward view.
This is not whole-frame FPS or certified low-camera/terrain-clearance evidence.

Artifacts/guards/byte packets and raw horizon planes:
`docs/evidence/primary-camera-batch-20261107/`. Exact A planes are deduplicated
against `retained-primary-profile-20261107`. Tests regenerate camera packets,
decode native timestamps, verify finite raw words and reject forged summaries.
