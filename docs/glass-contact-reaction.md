# Glass Contact Reaction Tracking

Checkpoint 2026-10-05. Mass-independent **glass-only** contact reaction
aggregates inside shared `shaders/compute/liquid-glass-contact.wgsl`. This is
telemetry on the existing frictionless inelastic solver; it is **not** pressure
response, CCD two-way coupling, or ordinary Jolt wiring.

## Result Fields

`GlassContactResult` and `GlassResolveState` add:

| Field | Meaning |
| --- | --- |
| `reactionDeltaVelocity` | Vessel **opposite** particle delta-v summed over glass events. No mass, no `dt`. |
| `reactionMoment` | `sum cross(surfacePoint, oppositeDv)` at each event’s **solver-origin** surface point. Not `cross(endpoint, aggregate)`. |

Downstream must multiply both by actual particle mass (and apply COM conversion
elsewhere). Units here are m/s and m²/s before mass.

## Recorded Events

Included when an **inward** glass wall/bottom velocity correction runs
(`inward = dot(v_rel, n) < 0`, particle `dv = -n * inward`, vessel opposite
`= n * inward`):

- Translating fast path (relative CCD)
- Remaining-time initial support contacts (penetrating overlaps reject)
- Remaining-time TOI glass hits
- Final manifold wall/bottom projection iterations

Excluded:

- World-floor velocity/position corrections
- Position-only depenetration / skin nudges when `inward >= 0`

## Translating Surface Reconstruction

Translating CCD solves in center-relative space with a static pose at the origin.
On an inward hit it reconstructs the solver-frame impact surface as:

1. `elapsed = (dt - remaining) + remaining * hit.fraction`
2. `center = c0 + linearVelocity * elapsed`
3. `surfaceRel = hit.position - normal * (clearance + radius)`
4. `surfaceSolver = center + surfaceRel`

Moment uses `surfaceSolver`, not the step endpoint.

## Failure And Zeros

Any resolve/projection failure returns **exact zero** reaction for the whole
invocation (`glassFail` / `glassResolveFail`). Partial aggregates never escape.
Successful contact-free paths keep exact zero. Non-finite oppositeDv, surface,
per-event moment, or aggregate sums fail closed to zero reaction.

Propagation is explicit through `GlassReactionAccum` / resolve state fields.
No `var<private>` reaction globals.

## Public API Compatibility

`resolveGlassContact` / `resolveLiquidWorldContact` argument lists are unchanged.
`liquidWorldProjectFinalVelocity(...)` arity is unchanged for
`liquid-frame.wgsl` (prior reaction implicit zero). Resolve entry points use
`liquidWorldProjectFinalVelocityWithReaction` to carry CCD aggregates into the
manifold pass. Callers may ignore the new result fields.

## Open Gates

- Motion/frame hosts do **not** read or publish these fields yet.
- Not wired to Jolt, capillary rigid feedback, or ordinary glass rigid frame.
- Diagnostic instrumenter covers every `glassResolveFail` call; tests compare site counts.
- Do not mark pressure or full two-way fluid↔rigid coupling complete.

## Production Reconstruction Fix

An independent audit found that raw CCD impulses plus the former whole-travel
velocity reconstruction double-count collisions: a hit at time t contributes
only (1-t/dt) of its change to average travel, followed by another projection.

`engine/water/liquid-step.mjs`, `shaders/compute/liquid-frame.wgsl`,
`rhi/liquid-fluid-gpu.mjs`, and `native/src/bin/liquid-fluid-probe.rs` preserve
immutable POST-CCD position and terminal velocity before density:

```text
velocity = predictionVelocity + (constrainedPosition - predictionPosition) / dt
```

Reconstruction binds snapshots at b1/b2; commit/rollback keep original frozen
bindings. Refresh snapshots each substep. Two private capacity-sized buffers,
two GPU copies, no extra shader bindings. Pause/finite/sticky-failure/ownership
checks remain. This is active in the ordinary solver, not just a probe.

Later coupling must account prediction impulses, actual constrained density
displacements / physical dt, and final projection increments once. Raw
pseudo-time contact impulses / dt do NOT equal constrained displacement;
remaining-time weighting and stabilization bias must be distinguished.
Glass/floor attribution, angular balance, root publication and rigid substep
interleaving remain required; capillary-only feedback is not pressure.

## Reproducible Evidence

- `node --test tests/glass-contact-reaction-source.test.mjs tests/glass-contact-reaction-fixture.test.mjs tests/glass-contact-diagnostic.test.mjs tests/liquid-ccd-velocity.test.mjs`
- `tests/glass-contact-reaction-gpu.html`: actual shared contact shader/readback,
  analytic impulses/moments, floor exclusion, distinct impact points, overlap
  and partial-budget rejection;11 contact cases plus3 production glancing
  cases passed after the precision fix below, errors empty.
  Evidence: `.air-agents/glass-glancing-contact-gpu-20261005.json`.
- `tests/liquid-boundary-fluid-gpu.html`:44 actual production transaction cases
  passed after reconstruction change, errors empty. Evidence:
  `.air-agents/glass-contact-fluid-regression-20261005.json`.
- Full1580JS tests passed in40.863s; web build and Pro assembly passed.
- `cargo check --offline --no-default-features --manifest-path native/Cargo.toml --bin liquid-fluid-probe` passed. Default-feature check failed because CMake was absent from this shell PATH, not a demonstrated Jolt code defect. Native GPU runtime was not executed.

Cursor d1a9ced5 completed152.564s/three allowedfiles/no violations. Codex Turing
found the accounting defect and reviewed integrated fixes without a blocker.
Probe evidence is not full pour/puddle/visible-volume/performance/native
acceptance or a public deployment.

## Radial Shortcut Precision Repair (2026-10-05)

Historical failing input: position[.03,.04,.01], velocity[1,0,0], dt.009,
radius.001, tolerance1e-7, density iterations1, maxWork8192. The guard used
height.12 in a radial quadratic precision estimate:16 f32 ulps is2.289e-7,
so every analytic attempt failed immediately (root[1,1,1,0]). Simply falling
back to SDF produced root[1,263,1,0]:7 evaluations to the first hit, then
256 unsuccessful conservative steps along the almost-tangent curved wall.
Cursor review3e5beedf independently reproduced this failure in f32.

The shared contact WGSL now estimates radial arithmetic from local x/z and
outerRadius+particleRadius. Only a descending inner-cavity bottom candidate
adds y and bottomThickness+radius. Unused height does not enter the estimate.
The16-ulp check and caller tolerance are unchanged. Unsafe analytic shortcuts
start bounded SDF advancement at t=0 rather than rejecting the whole sweep;
actual SDF/normal, overlap, finite, work and contact-count checks still apply.
Unresolved SDF traversal remains a real failure, not a fabricated hit.

Actual production GPU short/long/upper-cavity cases have root status[0,6,0,0],
[0,22,0,0], [0,6,0,0] and agree with CPU terminal velocities within2e-4.
The longer case uses dt.025/start[.02,.04,.012]/velocity[1,0,.2]; upper cavity
uses y.11 and rotated radial motion. Shared contact shader SHA256:
01b52c860aea86fc70c3272f9367da945efeb4c9bd8384bb11e16b637291a54f.
Whole44-case production transaction regression passed again, errors empty:
`.air-agents/glass-glancing-fluid-gpu-20261005.json`.
Full1581JS tests/41.511s, web build, Pro assembly and no-default-feature Cargo
liquid-fluid-probe check passed. Cargo does not prove native GPU execution.
Ordinary menu Glass/Jolt trajectory ran beyond40simulationseconds with no
console errors; inspected `.air-agents/glass-glancing-ordinary-scene-20261005.png`
and corresponding JSON. At256x144 observed43-47completed renders/s, update
including queue~21ms, draw including queue~16-17ms. Visible liquid volume,
pour/puddle, full two-way coupling and final FPS remain unaccepted.
The previous Cursor audit a451c15a never launched (snapshot changed); no
delegation claim or paid retry is attributed to it.
