# Root-Gated Rigid Boundary Impulse

Checkpoint2026-10-05. Integrated GPU transaction with the acceptance below.
This is the capillary boundary-energy reaction only, not
pressure/contact impulse, an actual Jolt body or complete two-way fluid coupling.

## Units And Body Ownership

`engine/water/rigid-boundary-impulse-reference.mjs` independently sums body
forces from the combined F/B force allocation. For each first-bodyCount B:
linear impulse += F_B*dt, angular impulse += (B-center) cross F_B*dt.
Units are N*s and N*m*s, about the frozen vessel center in solver-local axes.
Do not negate an already computed solid force again. Stationary floor samples
after the body prefix are excluded, not transferred into the vessel's reaction.
Pose rotates coordinates; scalar volumes remain separate unchanged weights.

`tests/water-rigid-boundary-impulse.test.mjs` anchors analytic off-center
forces/torque, frame translation, ignored floor/fluid force, pause, empty body,
counts, finite input and no mutation. This oracle does not apply Jolt impulses.

## Transaction Schedule

`rigidReaction:true` requires posed, volume-weighted boundary configuration.
Only `stepFrame` is allowed; legacy `step` must reject before commands.
Begin reaction zeros private accumulated impulse once per frame, not root
status. Each substep reads actual accepted energy forces, posed B coordinates
and the same frozen vessel center used by collision. Reduction errors set
sticky root failure. Accumulation adds all substeps, including zero paused
contribution, without clamping or erasing an earlier failure.

At the end: validate physical root, validate reaction, publish physical root,
publish reaction. No acceptance-changing failure may be introduced after
publication begins. A rejected substep invalidates the entire physical frame
and its reaction, including earlier successful private work.

Feedback48B has vec4 linear/vec4 angular impulse (padding zero), then raw
vec4u(attempt frameId,accepted,0,0). Rejection publishes fresh zero impulse
with accepted0, not retained prior feedback. The host counter increases only
after actual queue.submit; IDs are positive u32 and exhaustion rejects before
encoding. Counter identity is per GPU owner, not a global scene/body epoch.
Caller uniforms retire only after its submission fence.

## Required Jolt Consumer Contract

Returned boundaryReaction.buffer is persistent latest feedback, NOT a frozen
per-frame CPU object. A consumer must copy the48B record in the ordered queue
before encoding the next fluid attempt, await that copy's fence, and verify
expected owner/body generation, frameId and accepted1. Apply exactly once
between synchronous Jolt steps, never from within a solver callback. Destroyed
or replaced owner responses must not enter a new body. Readback of the tiny
feedback record is not permission to read all particle positions each frame.

The Jolt bridge, body generation/lifetime, moving vessel dynamics and accepted
feedback snapshot queue are NOT implemented by this milestone. Pressure/CCD
reactions remain open; applying only this capillary reaction and claiming full
physical feedback would be incorrect. Default scene authoring, pouring/puddle
volume, native parity and actual frame-time acceptance are also open.

## Actual GPU Acceptance

The existing `tests/liquid-boundary-fluid-gpu.html` browser page ran43cases
on WebGPU with maxStorageBuffersPerShaderStage8. All passed, with GPU errors[]
and browser warning/error logs[]. Evidence:
`.air-agents/rigid-reaction-gpu-20261005.json`. Shared reaction WGSL SHA256:
`e5b2792b199654d21871f7c97de999c8a98698db30edc6b3d601041dca1fe069`.

Nine reaction cases cover body-only torque, excluded floor, untrimmed359sample
6cm glass, two-substep accumulation, pause, no body, invalid volume and actual
GPU weight corruption after a healthy first step, including sticky pause.
The independent weighted CPU force/impulse oracle compares each substep at its
captured frozen center. Largest component discrepancies:5.13e-13N*s linear,
4.42e-15N*m*s angular. Rejected whole frames publish exact zero and accepted0;
healthy metadata contains the expected attempt ID and accepted1.

This evidence is not default12cm vessel accuracy, a Jolt execution, pouring,
puddles, native Vulkan execution or a frame-time measurement. Worker reduction
initially replaced prior substep impulse; integration corrected it to sum the
previous working record. The two-substep GPU oracle proves this correction.
