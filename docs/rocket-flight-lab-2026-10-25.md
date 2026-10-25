# Rocket Fixed-Step Flight And Bounded Plume

Continues docs/rocket-import-render-2026-10-25.md. Full rocket/engine goal remains
open; this is an actual flight lab, not ordinary launch-scene/native acceptance.

## Ownership And Methods

- engine/game/rocket-flight-runtime.mjs owns injected RocketFlight WASM bodies,
 120Hz fixed steps, retained time remainder and bounded30-step catch-up. Commands
  never integrate translation in JS. Invalid controls reject before physics;
  partial multi-body solver failure poisons publication, rather than rendering
  parent/debris at mixed times. Owned snapshots and exactly-once disposal.
- engine/effects/rocket-plume-state.mjs consumes SAME accepted ABI1 engine effects,
  body pose and velocity. Flame requires burning engine; smoke birth additionally
  requires atmospheric density. Six-second default smoke lifetime/192-smoke cap,
 16 overlapping flame samples per nozzle/max8nozzles. Absolute budget512 particles.
  Authored nominal thrust controls jet extent/opacity. World positions stay f64
  until camera-relative packing. Optional analytic spherical ground deflects smoke.
- shaders/webgpu/rocket-plume.mjs + rhi/rocket-plume-pass.mjs are one small opaque-
  depth-tested transparent pass: six-vertex instanced billboards, premultiplied
  linear emission/coverage, no pixel loops/textures, no depth writes. Center-depth
  sort is approximate, not volumetric multiple scattering. Frame-fenced buffer
  pool max16views, distinct per-view uniforms; empty input does no GPU work.
- env/browser/rocket-flight-lab.mjs + tests/rocket-flight-gpu.html connect real
  mesh, shared physics, throttle/cutoff, arrow steering, ground reference and plume.
  Five nozzle locations/50m overall art size and vehicle parameters are explicitly
  authored lab values, NOT calibrated Soyuz data. No hidden orbit snap.

## Actual Evidence

`node tools/verify-rocket-runtime.mjs .air-agents/rocket-wasm-api-20261025`:
11 assertions PASS using actual generated WASM, not a JS substitute. Identical
accepted frames for120Hz vs60Hz host inputs; positive-TWR lift, fuel/effects,
cutoff, separation/coasting, owned publication and60s circular coast within0.1m.
New focused tests20PASS including actual Naga plume source validation:

```text
node --test tests/rocket-flight-runtime.test.mjs tests/rocket-plume-state.test.mjs tests/rocket-plume-pass.test.mjs
```

Existing Chrome tab1570324372, trusted HTTPS4202/tests/rocket-flight-gpu.html:
Clean selected source export: all51 focused importer/pose/control/runtime/plume
tests PASS/0SKIP, with explicit AIR_WGSL_VALIDATOR pointing to available CPU Naga
tool; actual runtime verifier11assertionsPASS against previous clean built WASM
(Rust/API blobs unchanged). Standalone browser host esbuild bundle PASS846909bytes,
not whole game build/public/native acceptance.
actual pipeline creation observed opaque22.2ms/plume50.8ms initially; later
opaque30.7ms/plume0.8ms. These are observed creation times, not universal cold
compile guarantees. Full scene/GPU frame budget unmeasured.
Background RAF stalls caused the bounded realtime host to pause; did NOT restart
Chrome or pretend this was realtime FPS. Added explicit bounded1s manual QA step
(four0.25s calls). No unbounded catch-up or silent elapsed-time loss.

Live accepted images: opaque source model, continuous five-jet flame and smoke.
Initial separated-bead look was caught visually, fixed with overlapping kernels,
then rechecked. At t4s: altitude137.2162579447031m, speed56.58723716749735m/s,
fuel192763.30429499038kg, thrust5500000N, flame=true,200particles, errors empty.
After cutoff at t5s: altitude188.87654536031187m, speed46.7354287615971m/s,
EXACT unchanged fuel, zero thrust/flame/smoke birth,120 surviving smoke particles.
At t10s: altitude299.6532835783437m, speed2.4028324726360033m/s, same fuel,
zero particles/errors and safeOrbit=false. Smoke retires; ascent is not orbit.
These are fictional lab-vehicle measurements, NOT a validated real Soyuz launch.

## Limits And Next Gate

No Jolt rocket contacts, launch-tower constraints, actual stage art partitions,
fairing/payload geometry, separated mesh instances, planetary renderer/atmosphere,
optical post chain or native application connection. Ground contact explicitly
stops the lab with an error; no fake floor response or collider-parity claim.
Arrow dispatch is wired but foreground keyboard/gameplay acceptance remains open;
the live check used manual steps because foreground timing was unavailable.
Visual plume is a bounded approximation, not combustion CFD/photoreal smoke.
The lab serializes GPU retirement for QA and must NOT be promoted as a production
100FPS host. Existing game/main/menu/build remain unchanged; no public deployment.
Codex shader specialist Arendt implemented/reported3files, coordinator reviewed,
integrated real state/host and visually corrected plume continuity. Worker closed.
Next implementation priority is existing planetary RHI + real Jolt pad contacts
and authored visible stage partitions. Do not add another replacement world or
physics solver, or repeat source-only successes as completion of that integration.
