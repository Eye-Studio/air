# Static world clear-air boundary

## Cause And Implementation

`engine/render/static-world-layer.mjs` previously packed unconditional
`[.012,.016,.02] + max(sunElevation,0)*[.04,.05,.06]` into ambient words60..62.
Sun-off, atmosphere-off and vacuum therefore retained light. It now calls
`estimateAtmosphereSkyBoundary` from `engine/render/atmosphere-sky-boundary.mjs`
once per view on CPU, using existing Sun intensity/direction, Sun/atmosphere
flags and atmosphere density. Deep night and disabled sources return zero.
The shared clear-air estimate is linear in Sun intensity, not a new energy floor.

The only API addition is optional construction argument
`atmosphereDomain: {gravityCenter: [x,y,z], radiusMeters: number}`. Coordinates
are F64 world metres in the anchor's frame; radius must be finite and positive.
Malformed explicit metadata is rejected, including anchor-at-center. Radial up
and height are captured at construction using `anchor - gravityCenter` in F64,
then `hypot(radial) - radiusMeters`, before local/F32 terms. Caller metadata
mutation cannot change the captured boundary. No camera height is substituted.
Omission uses local up and a zero-height approximation, not guessed frame fields.

## Coordinator Handoff

Coordinator wired `env/browser/forest-world.mjs` to activate authored
planetary height after the worker handoff.
The existing `forest.ground.spec.body` preserves the actual authored body from
`engine/game/forest-scene.mjs` / `forest-ground.mjs`. Add to its existing
`createStaticWorldLayer` call:

```js
atmosphereDomain: {
  gravityCenter: ['x','y','z'].map(k => forest.ground.spec.body.center[k]),
  radiusMeters: forest.ground.spec.body.radius,
},
```

No frame ABI, binding, format or pass dependency changes. The104-word/416-byte
Float32 packet, matrices, direct Sun words, viewport and commit/discard history
remain unchanged. Browser path: app creates ForestWorld, captures rigidDraw;
`env/browser/presenter.js` calls `createForView`, then RHI draws rigid surfaces.
`shaders/webgpu/rigid-surface.mjs` adds `albedo * ambient`; the Pro surface uses
the same BRDF. Sky boundary remains separate from direct Sun map visibility.

Native is a distinct caller: `native/src/gfx/renderer.rs` calls
`NativeRigid::prepare_static` / `static_frame` in `native_rigid.rs`, which STILL
packs the old floor. This bounded JS change does not fix native parity.

## Checks And Limits

`node --test tests/static-world-sky-boundary.test.mjs tests/atmosphere-sky-boundary.test.mjs tests/forest-runtime.test.mjs`
passed13/13. New focused tests exercise deep night, Sun/atmosphere off, zero
density/intensity, energy scaling, twilight/density agreement, explicit metadata
validation, F64 global offsets, radial up, caller mutation, camera independence,
unchanged nonambient packet words, separate views and presented history.

No full suite, build, Cargo, assembly, Naga, GPU, browser, performance or commit
was run by the worker. Later coordinator checks are recorded in
`docs/forest-optics-and-night-fog-2026-11-09.md`. This is an anchor-level unoccluded clear-air boundary approximation,
NOT occluded hemispherical sky GI, per-surface height/normal integration, actual
fog irradiance, multiple scattering or optical Sun extinction. No shader loops
or GPU work were added. Coordinator caller wiring, native parity, ordinary
browser day/night/twilight/Sun/atmosphere controls, image/console/GPU-error and
frame-time checks remain open; unit success is not visual acceptance.
