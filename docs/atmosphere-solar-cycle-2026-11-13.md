# Static Solar Quadrature Cycle

Later packed-resource and actual full-RHI integration supersedes the unconnected
owner limits below: see `solar-history-full-rhi-2026-11-13.md`. Earlier unpacked
archives remain historical evidence, not current-source GPU qualification.

## Scope

OFF prototype, not registered in the renderer. This continues the one-query
estimator in `atmosphere-solar-estimator-2026-11-13.md`; no production FPS claim.
`shaders/webgpu/atmosphere-solar-cycle.mjs` accumulates linear HDR scattering
in a 16-byte F32 sum/U32 phase mask. Transmission remains current, not averaged.
Each estimate already contains the twelve-stratum weight.

A complete twelve-phase cycle with unchanged inputs recovers the fixed
quadrature within floating-point error. Intermediate deterministic means are
not automatically unbiased. Rejection/reset-conditioned histories have no
unbiasedness guarantee either.

## Invariants

Reset precedes validation. Invalid previous state or addition overflow clears
and rejects; invalid incoming estimates and duplicate phases preserve valid
history. Completion describes the returned mask, including rejected updates.
The helper cannot authenticate camera, ray, Sun, geometry or world generations.
It supplies no resources, RNG, reprojection or runtime history lifecycle.

## Evidence

`docs/evidence/atmosphere-solar-cycle-20261113/gpu.zip` contains the executed
module, inputs, protocol, report and raw persistent-buffer readbacks:
54 records, three rays with separate submissions for twelve phases, duplicates,
invalid phases, explicit resets, corrupt previous states, overflow, negative
samples, sunless and disabled atmosphere. No GPU errors were reported.
Completed means use the predeclared relative gate `64 * 2^-23`; transmission
is bit-exact against the current reference. Replay independently checks F32
sums, every intermediate mean, masks, persisted bytes and output sentinels.
Intermediate division uses a relative `2^-22` replay tolerance (plus the smallest
F32 subnormal), because GPU reciprocal division need not equal CPU rounding.

Run `node --test tests/atmosphere-solar-cycle.test.mjs
tests/atmosphere-solar-cycle-evidence.test.mjs tests/wgsl-module-selector.test.mjs`.
The source test also runs available Naga validation. Selector support for WGSL
`countOneBits` is shared infrastructure, not activation of this prototype.

Independent Codex review found no concrete guard defect and identified the
intermediate-mean coverage gap, now checked by replay without another GPU run.

## Remaining Acceptance

`engine/render/solar-cycle-lifecycle.mjs` now supplies an OFF host transaction:
prepare snapshots a caller-owned complete byte fingerprint; commit advances a
submitted phase; discard leaves the last committed identity and phase intact.
Changed identity resets, and completed static cycles request reuse rather than
duplicate ingestion. Four host tests cover all twelve phases, retries, identity
mutation/length changes, cross-owner tokens, invalidation and disposal.

This is not itself a GPU owner. Integration must use separate previous/next
history buffers so an unsubmitted/discarded encoder cannot overwrite committed
state. Only successful queue submission may commit; later device/queue failures
must invalidate history before reuse. The fingerprint producer must include
shader bank, view, camera/ray/jitter, depth, Sun, medium, scene and world changes.
No such complete production fingerprint producer has been wired yet.

`rhi/solar-cycle-history.mjs` now owns the two separate FP32 buffers and a
16-byte phase/reset/reuse/width uniform. It borrows an encode callback, requires
explicit validation after submission, and publishes only after validation plus
queue fence. There is one pending or awaiting submission per owner. A failed
submission poisons reuse; confirmed device loss destroys resources and refuses
publication even when validation finishes later. Partial allocation failure
destroys only resources that have never been encoded. Budget is `32*w*h+16`
bytes, bounded by the caller budget and device buffer limits.

Actual D3D12 resource test: `tools/solar-cycle-history-gpu.mjs` produced fourteen
six-pixel readbacks through this owner: twelve phases, complete reuse, identity
reset, preceded by an encoded but unsubmitted/discarded update. Archived in
`docs/evidence/solar-cycle-history-20261113/gpu.zip`; independent replay checks
every pixel and source provenance. Estimates are synthetic here: this proves
pingpong resource behavior, not atmospheric image quality or full-RHI cost.
Ten host tests cover the transaction plus resource owner, including independent
review findings on partial allocation and loss between fence and validation.

Independent architecture review identifies the insertion point as only the
`primarySegmentResolved` calculation in `applyProEffectsAtmos`, called from
`atmosphereMain`. Keep current transmission, finite/non-ring eligibility,
clouds, glow, and the framegraph's selected atmosphere input/output unchanged.
Exclude incompatible mapped/cooperative/aerial-field modes until qualified.

## Owned Finite-Primary Pass

`shaders/webgpu/atmosphere-solar-history.mjs` now implements that OFF insertion.
It preserves canonical functions and clones only the finite resolved compositor
branch. Complete valid history reuses scatter and evaluates current twelve-step
extinction without a solar/body query. Invalid histories use canonical transport.
Ineligible pixels clear next-state records; incompatible texture dimensions fall
back to ordinary composition. Clouds, glow and unresolved paths are unchanged.

`rhi/atmosphere-solar-history-pass.mjs` compiles the actual `atmosphereMain` with
explicit borrowed scene/atmosphere layouts and the pingpong history layout.
Encode requires matching declared full-target mono dimensions, with no view
offset. The caller must supply truthful current-target metadata; opaque bind
groups cannot be inspected here. This rejects under-dispatch after resize.
Preparation plus retirement failures are preserved in an AggregateError with
an explicit `retire()` retry capability, rather than dropping either failure.

Actual D3D12 execution through this pass produced fourteen 2x3 RGBA16F output
pairs against the canonical entry/compositor: twelve phases, completed reuse,
then sunless identity reset. The predeclared completed-output gate is one
positive F16 representable step; observed completed/reset pairs were bit-exact.
Partial outputs differ, confirming this was not a silent canonical bypass.
`docs/evidence/atmosphere-solar-history-pass-20261113/gpu.zip` contains modules,
inputs, executed sources and raw outputs. The same run rejects incompatible
declared dimensions at the host boundary. Geometry/G-buffer are synthetic;
this is NOT full production RHI, scene coverage, motion or FPS acceptance.
Tests include Naga compilation of the actual entry and error-retirement retry.

Next integration must bind a renderer/source bank, produce a complete frozen
fingerprint, route the framegraph input/output and submit/validation lifecycle,
and measure an actual scene. No default registration or deployment follows this
isolated pass. Moving camera always resetting may erase the intended benefit;
do not present static convergence as moving-view quality or performance.

Actual-frame integration, phase distribution conditional on jitter, moving
history validity, cuts/resize/rebase invalidation, HDR range and ordinary-scene
GPU cost remain open. Static synthetic visibility is not planetary coverage,
moving-image quality or a twelvefold frame-rate improvement.
