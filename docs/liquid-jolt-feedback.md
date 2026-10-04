# Synchronous Jolt Rigid Feedback Consumer

Checkpoint 2026-10-05. Applies decoded capillary reaction snapshots to a live
Jolt WASM body between steps. Not the GPU snapshot queue, pressure/CCD reaction,
ordinary cup scene wiring, rigid interleaving, native parity or FPS acceptance.

## API

`engine/physics/liquid-rigid-feedback.mjs::createLiquidRigidFeedbackConsumer({
Jolt, ownerGeneration, bodyGeneration, solverFrameGeneration,
frame:{origin:[x,y,z], axes:[[xaxis],[yaxis],[zaxis]]}, getBodyContext,
firstFrameId=1})`.

Factory validates positive u32 generations, finite CPU-double origin and
orthonormal **right-handed** axis columns (solver-local → Jolt local).
`getBodyContext()` is synchronous and must return a live guarded context
`{body, bodyInterface, ownerGeneration, bodyGeneration, solverFrameGeneration,
isStepping}` or null. Generations are checked before any body pointer use.

`apply(decodedSnapshot)` is synchronous and returns whether an accepted impulse
was applied. Snapshots require positive `frameId`, matching configured
generations (including coordinator `solverFrameGeneration`),
`momentReference:'solver-origin-v1'`, and finite f32-representable linear/angular
length-3 arrays. `accepted:false` demands exact zero impulses, marks the frame
consumed, and performs no Jolt calls or activation.

## Chronology And Faults

First expected id defaults to `firstFrameId` (1). Exact repeats of the last
consumed id are ignored without reapply. Gaps or other out-of-order ids throw
before mutations. Reentry and use-after-dispose throw. Null/replaced context or
anything except explicit `isStepping:false` rejects before mutations without
consuming. Only dynamic bodies are eligible. Frame IDs never wrap after u32
maximum. After any partially
mutating Jolt error the consumer poisons, marks that frame consumed, destroys
temporary vectors, and never retries the impulse.

## Moment Conversion

Version1 moments are about the fixed solver origin. With column axes R:

- `C_local = R^T * (body.GetCenterOfMassPosition() - origin)`
- `K_COM = M0 - C_local × J` (do not negate solid force again)
- Rotate `J` and `K_COM` once: `J_jolt = R*J`, `K_jolt = R*K_COM`

Allocate both `Vec3`s before the first mutation. Apply
`bodyInterface.AddImpulse(id, J)` (COM overload) and
`AddAngularImpulse(id, K)`. `ActivateBody` is optional only for inactive bodies
on accepted nonzero application. Live context owns body/world; the consumer does
not create worlds, touch GPU, read particles or run async work.
Require finite COM in the bounded solver-local4096m frame and finite f32
rotated impulses after conversion, before vector allocation or body mutation.

## Verification Limits

`tests/liquid-jolt-feedback.test.mjs` covers host guards plus one bounded real
WASM world (gravity/damping off, isolated dynamic box): point impulse versus
COM+moment Δv/Δω, rotated frame with nonzero origin/COM, pure couple
(`J=0`, `|M|=1e-5`), rejected zero, duplicate/gap/generation/stepping/nonfinite/
reflected-frame and partial-failure poison. Coordinator owns the snapshot queue,
fluid root and browser GPU↔Jolt harness; those remain disjoint from this file.

## Actual GPU To Jolt Acceptance

`tests/liquid-boundary-fluid-gpu.html?jolt=1` executes44production GPU cases,
including10 same-encoder feedback snapshots applied to a real Jolt WASM dynamic
sphere. Isolated fixture mass0.2kg/radius0.04m, no gravity/damping, nonzero
origin and90degree solver-to-Jolt rotation. Independent mass/inertia oracle:
maximum linear error7.105427357601002e-15m/s and angular error
6.219380563397651e-11rad/s; duplicate application changes neither velocity.
Finite velocity/COM checks run before comparison and after actual Jolt Step.
Fixture identities7/9/5 are fixed independently of incoming snapshots.
Evidence `.air-agents/rigid-feedback-jolt-gpu-20261005.json`; errors[]/console[].
Each GPU case has a fresh owner/consumer; this page does not establish ordering
across independent cases. Persistent-consumer history/replacement safety is
covered by host regressions and the actual-WASM unit test, not this page.

Darwin reviewed the synchronous consumer without concrete source findings;
coordinator fixed NaN-fail-open fixture acceptance and expanded lifetime,
reentry, exhaustion, stale-pointer, overflow and irreversible-fault tests.
Cursor jobdb8b9e21 completed122.094s, three allowed files/no violations;
coordinator added explicit phase/dynamic/output guards before integration.
Full1555JS tests passed40.776s, browser build and Pro assembly passed. These
are not native GPU validation or playable glass scene/FPS acceptance.
