# Glass World Reaction Consumer

Checkpoint 2026-10-05. Opt-in wiring of the existing synchronous capillary/contact
Jolt feedback consumer into the dedicated glass rigid world. Coordinator owns
RHI capture queues, host scheduling and ordinary browser runtime acceptance.

## API

`engine/game/glass-rigid-world.mjs::createGlassRigidWorld({
Jolt, scene, createPlanner, reactionFeedback=false })`

Default `reactionFeedback:false` keeps the one-way speculative trajectory path
unchanged (multi-substep prepare, no consumer).

When `reactionFeedback:true`:

| Surface | Role |
| --- | --- |
| `reactionCapture` | Frozen identity metadata only: `ownerGeneration=1`, vessel `bodyGeneration`, `solverFrameGeneration=1`, `momentReference:'solver-origin-v1'`, origin `[0,0,0]`, identity RH axes. **Not** a GPU queue. |
| `prepare(intent, dt)` | Coupled mode requires `0 < dt <= scene.fixedStep` (single substep) and the previous committed step's reaction. Plan `commit`/`cancel` are wrapped so reaction cannot run between speculative trial and commit. |
| `applyReaction(decodedSnapshot)` | After an accepted plan commit and before the next prepare. Requires `accepted:true`, between-step phase, no outstanding plan. Delegates to `createLiquidRigidFeedbackConsumer` (chronology/duplicate/generation retained). |

Consumer context uses the live vessel `body.body`, world `bodyInterface`, and the
same generations as `reactionCapture`. Dispose order: consumer → planner →
body → floor → world.

## Staggered One-Step Contract

Explicit GPU → Jolt stagger for one committed rigid substep:

1. `prepare` speculative single-substep trial (world restored before return)
2. host validates GPU publication and decodes the immutable reaction snapshot
3. host `commit`s exact packed pose and calls `applyReaction`
4. next `prepare` reads the reacted body velocity

No implicit reaction iteration inside prepare/commit. No continuum wall-pressure
claim. Pose after reaction remains the exact packed GPU-accepted commit;
only `scene.vessel.linearVelocity` / `angularVelocity` refresh from the actual
post-impulse `body.getSnapshot()`.

`applyReaction` returns `{ applied, frameId, linear, angular, body }` from the
decoded snapshot and live body metrics — not a fake force. Duplicate frame IDs
leave velocities unchanged (`applied:false`). Invalid payloads fail before Jolt
mutation where the consumer already rejects them. Any fault after consumer
mutation or scene velocity publication poisons the world so later `prepare` is
forbidden (host-fatal).

One reaction frame belongs to one committed substep. A second fresh frame cannot
reuse the same window; a duplicate cannot satisfy the next window. Even an
accepted zero impulse satisfies its own step. Cleanup retires consumer, planner,
body and floor before destroying the world. A failed removal/destruction keeps
the needed handles alive for a later `dispose()`; gameplay remains disabled.

## Ordinary Browser Host

`env/browser/glass-liquid.mjs` opts into contactReaction/contactImpulse/
densityContactReaction when `glassRigid=1` or the experimental Jolt button is
enabled. `rhi/glass-liquid-runtime.mjs::submitFrame` forwards capture options.
One capacity1 queue captures48B in the fluid submission; root/surface feedback
and snapshot maps run concurrently, then the accepted impulse is applied before
the next Jolt step. Lifetime ownership includes the queue. Synchronous surface
reconstruction failure cancels its already captured ticket and stops the host;
it does not roll back an already submitted fluid frame.

## Limits

Ordinary opt-in two-way staggered contact coupling now runs. It is not implicit
continuum wall-pressure coupling, capillary body reaction, pour/puddle/volume
acceptance, native parity or performance acceptance. At256x144 the inspected
browser run rendered about60completed frames/s but advanced only about half
real time: clock66.05s with67.59s dropped.120-sample update+queue+feedback median
14.7ms/p9516.7ms, draw+queue median10.9ms/p9512.4ms. These are host elapsed times,
not GPU timestamps. A120Hz rigid step launched only from RAF further caps update
rate; scheduling and solver cost need optimization without skipping reactions.

## Evidence

```text
node --test tests/glass-rigid-world.test.mjs
```

Real WASM cases cover impulse Δv vs inverse mass, duplicate no-op, next prepare
using reacted velocity, rejected/nonfinite snapshots, generation/order, pending
plan rejection, coupled multi-substep rejection, and retry after RemoveBody/
DestroyBody failure. No duplicated
solver algorithm — application stays in `liquid-rigid-feedback.mjs`.

Runtime test covers capture forwarding and cancellation after synchronous surface
failure; startup harness includes the actual feedback module. Final full1602JS
tests passed; the22-test runtime suite separately passed. Web build passed.
Ordinary WebGPU/Jolt scene evidence (including mouse
grab and nonzero applied impulse) is `.air-agents/glass-two-way-scene-20261005.json`
and `.png`. Console had no errors; FBX import warnings from the general game
loader remain. Cursor consumer worker and independent Codex source review ran;
the cleanup finding was fixed and covered by two real WASM regressions.
