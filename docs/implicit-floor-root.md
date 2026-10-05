# Implicit finite floor: force consumer and production fluid root

## Implementation

`rhi/liquid-boundary-capillary-gpu.mjs` accepts optional
`implicitFloor: { floorY, anchorXZ }`. Requires weighted rest volumes, fixed
counts, <=512fluid/2048real samples. Keeps posed glass and rigid reaction,
replaces global floor/CSR force staging with `liquid-implicit-floor-gpu.mjs`,
allocates exact combined real capacity and snapshots configuration anchors.

`engine/water/implicit-floor-kick-source.mjs` changes only the canonical kick
proof: `[0,n,n*729,n]`, bounded fluid/real/work counts. Offsets binding5 is
absent, never synthesized. Changed counted source anchors reject assembly.
dt/mass, overflow handling, sticky root rejection and publication are unchanged.
Legacy fixed/dynamic CSR remains default. Composer cleanup attempts all children,
retains failed destruction for retry and preserves initialization cause plus
retireResources. Encode exceptions require discarding the caller's encoder.

## Verification (2026-10-05)

Source server4176, existing IAB2/tab14:

- `/tests/liquid-implicit-floor-gpu.html`:15actual force AND kick cases,
  including483F/631glass and64spills/29184explicit floor. Force error<=8.223e-10N.
  Velocity matches force/mass*dt; invalid force restores original velocities,
  inactive tails/solid velocities unchanged. Console/GPU errors empty.
- `/tests/liquid-mixed-boundary-gpu.html?implicit=1`:9actual production root
  cases: posed rotation/translation, empty/resumed floor, pause, far glass zero
  reaction, healthy step then invalid body rest volume. Forces/reactions match
  explicit finite-floor oracle (<2.169e-11N/<1.296e-13 impulse). Rejected root
  retains fluid positions/velocities and vessel/clock bitwise, reaction zero.
  Console/GPU errors empty. Explicit floor producer is an oracle only here.
- `node --test tests/liquid-boundary-capillary-gpu.test.mjs tests/water-implicit-floor-kick.test.mjs`:
  19pass, including cleanup-failure/retry regressions.
- `npm test`:1705pass/0fail/40.075s; build and Pro assembly pass.
  Actual browser pages separately compile and execute new GPU pipelines.

Evidence: `.air-agents/implicit-floor-kick-gpu-20261005.json`,
`implicit-floor-root-gpu-20261005.json`. Host elapsed is not GPU-only timing/FPS.

## Limits And Next Gate

Ordinary Glass still uses old explicit floor staging. Next connect fixed
authored631glass samples, enforce collision/implicit-floor coherence and fenced
lifetimes, gate Jolt commit on both accepted reaction reads. Then full483particle
moving-glass pour and matched cadence. Do not double floor reserve, delete
particles, clamp forces or disable capillarity to pass.

Root fixtures use two fluid/one glass sample, not full pour. Ninth case rejects
zero body volume, not a failed floor producer. Resumed root case does not prove
poisoned real tails (separate force/kick page does). Optical puddle, wetting,
cohesion/film, native/cost remain open. All-real scans are not final acceleration.
