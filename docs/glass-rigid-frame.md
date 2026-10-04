# Speculative Glass Rigid Frame Transaction

Checkpoint 2026-10-05. Synchronous speculative Jolt frame planner for ordinary
glass scene integration. Dedicated caller-owned world only: the planner saves
and restores the entire `PhysicsSystem` via `StateRecorderImpl`. Coordinator
owns browser host wiring, world creation/teardown and runtime acceptance.

## API

`engine/game/glass-rigid-frame.mjs::createGlassRigidFramePlanner({
Jolt, world, scene, vesselBody, bodyInterface, isStepping, setStepping})`

`world` is a caller-owned `JoltInterface` (jolt-physics@1.1.0) whose
`GetPhysicsSystem()` exposes `SaveState` / `RestoreState`. Phase callbacks must
report between-step (`isStepping() === false`) outside `world.Step`.
Returns `{ prepare(intent, dt), dispose() }`.

`prepare(intent, dt)` rejects overlap, reentry, disposed/poisoned planners, and
non-positive `dt` above `fixedStep * 16`. It requires the live body pose to match
the committed `scene.vessel.pose` within `1e-6` (no hidden teleport), saves the
committed world, runs `1..16` real steps at `dt / ceil(dt / fixedStep)`, applies
bottom-origin grab via `applyGlassVesselControl` each substep, and packs actual
endpoint trajectories with `packLiquidMotionParameters` (gravity `(0,-9.81,0)`,
scene radius/tolerance/floor). Angular path is bounded by quaternion chord and
actual angular speed (`≤ π/2` per substep). GPU raw previous quaternion words and
packet continuity are preserved exactly. The trial world is saved, then the
**original** world is restored before return; prepare never mutates the scene.

Returned frozen plan `{ packets, finalSnapshot, commit(actual), cancel() }` has a
unique identity. `commit` validates caller-accepted feedback
`{ position, orientation }` against the last packet’s exact f32 sign-canonical
endpoints **before** any Jolt mutation, restores the trial world, then publishes
canonical packed `scene.vessel.pose` / `previousPose` / velocities.
`cancel` frees trial state and keeps the original world/scene. Double
commit/cancel are rejected. `dispose` may cancel a live uncommitted plan only.
`RestoreState !== true` or restore exceptions poison the planner; recorders are
destroyed on every branch.

## Ordinary Browser Entry And Ownership

`engine/game/glass-rigid-world.mjs` authors a dedicated hollow-glass world and
static floor at scene.floorY, with actual gravity. Use the ordinary Glass menu
entry and its `Включить Jolt-траекторию (эксперимент)` button, or loopback source
`http://127.0.0.1:4176/?glassRigid=1`. This flag is experimental, not default
activation or a public release. Pause/reset and existing arrow/mouse mapping
remain; only an active grab overrides velocity, release restores free dynamics.
The browser owns it through the existing lifetime helper; stop waits for pending
GPU feedback before body/world retirement. Rigid teardown failures propagate.

Micro-scale world settings: penetrationSlop/manifoldTolerance1e-5m,
speculativeContactDistance0.001m, LinearCast threshold0.1/maxPenetration0.01
(fractions of body inner radius per Jolt contract). Real-world rest regression
requires bottom >=floorY-50micrometers, not centimeter-default penetration.
This does not establish fluid-vs-faceted-rigid wall agreement.

World/body native interface association and collider dimensions are checked;
geometry is revalidated before every prepare and commit. Plans export copies
of f32 packets; all exported words must still match private records at commit.
Caller must submit those packets synchronously and never mutate them after
submission. Endpoint pose must match exactly, not merely round to the same f32.
Host validates root/surface feedback and compensated clock advance from packet
f32dt before commit. Feedback-getter reentry is rejected; any fault after trial
restore/scene publication starts poisons the planner instead of allowing cancel
and later simulation of mismatched states.

## Model Limit

The ordinary host currently supplies **one-way rigid trajectory to GPU fluid**.
It does not apply fluid reaction impulses to this world. The separately accepted
aggregate capillary consumer is not yet wired here. This is not full fluid
pressure response, CCD reaction, or rigid↔fluid substep interleaving. Do not
claim those from this checkpoint.

## Evidence

```text
node --test tests/glass-rigid-frame.test.mjs
```

2026-10-05: `node --test tests/glass-rigid-frame.test.mjs` — 4/4 pass,
`duration_ms` ≈192. Real WASM: prepare/cancel leave body+scene unchanged;
feedback reject leaves the original world; single matching commit updates body
and publishes scene pose; gravity floor rest (~0.05 m); grab multi-substep
packet continuity; pose mismatch / overlap / dt / dispose guards.

## Open gates

Superseding acceptance: ordinary browser scene ran past80simulationseconds,
validated GPU clock/pose and actual Jolt body, mouse grab published nonidentity
quaternion and altered position, then released cup returned to floor. At256x144
prototype pixels, observed52-54 GPU-completed renders/s, update+queue+feedback
median about21ms, draw+queue about16.6ms; not GPU timestamps or final performance.
Evidence `.air-agents/glass-rigid-scene-browser-20261005.json` and screenshot
`.air-agents/glass-rigid-scene-20261005.png`. No console errors; four existing
FBXLoader warnings remained (unsupported SpecularFactor/extra skinning weights).

Cursor0bdb81c4 completed185.527s/three allowedfiles/no violations. Coordinator
added world/host wiring, micro-scale settings, private packet integrity,
publication poisoning, commit reentry and actual-world/geometry guards. Nash
independently reproduced findings; fixes/regressions and final narrow recheck
left no source findings. Full1569JS tests passed41.587s, browser build and
Proassembly pass. No native execution, high-quality optics/FPS, two-way fluid
pressure/CCD/interleaving, pour/puddle/visiblevolume or public deployment acceptance.
