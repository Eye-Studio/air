# Whole-View Planetary Point Relief

## Scope And Diagnosis

The target is the existing spherical planetary surface, not another terrain
plane. `shaders/webgpu/global-relief.js` keeps the same v3/v4 radial field,
point data, actor protection, normals, RHI binding18 and CPU/Jolt publication.
This work does not add new geographic coverage or native source producers.

`tests/planet-wide-rays-gpu.html` loads actual ordinary actor23/0 and camera
Alps46.5/9.5 GLO-30/ETOPO sources through the existing service. It executes
the production scalar WGSL and RHI over a complete ray grid. A ray entering
the minimum-height sphere must cross the continuous radial surface. Selected
roots also use an independent f64 conservative CPU solver.

Projection modes are explicit: default `production` uses the game's half-NDC
convention; `projection=canonical` is a wider full-NDC120degree stress test,
NOT the ordinary camera projection. Orbit uses `view=orbit`. Grid dimensions
are bounded; dispatch batches are8192rays with completion between batches.

Original canonical256x192 source missed1966guaranteed crossings,1814also in
the shifted sky-clipping query. Evidence: `evidence/planet-wide-rays-2026-10-27/`.
Do not equate every observed dark material streak with these geometric holes.

## Method And Invariants

- Refine a point window's broad support sphere with conservative latitude-cone
  and longitude-meridian distances. Outside actual angular support, use the
  parent's certified bound, with steps capped before entering point support.
- Inside a bounded3x3cell rectangle,16height nodes bound all bilinear partial
  derivatives. Full-weight point regions use a signed ray-derivative interval,
  including local basis, radius and latitude variation. Transition belts use
  a scalar bound on the actual point/parent blend and smoothstep derivative.
- The local bound expires at the rectangle edge. A ray already certified to
  step beyond that edge skips the local node loads and retains its broad bound;
  do not force high-altitude rays to traverse every fine cell.
- A distant camera window uses local bounds only when its support and the
  actor's protected moat are disjoint. Overlap retains the combined bound.
- Trace sample `w` distinguishes a directional rate from a spatial gradient.
  NEVER apply the angular-momentum/spatial-gradient reduction to a directional
  rate. The executed thin-ridge negative mutation proves it skips first roots.
- 1.5x enlarged steps still require overlapping exclusion intervals and equal
  signs; otherwise retry the conservative step. Domain caps apply to both.
- v1/v2 budget remains192. v3/v4 budget1024 accommodates rare grazing rays;
  it is a ceiling, not a mandatory sample count. No fabricated sphere fallback.

## Verification And Open Gates

Initial local candidate production512x384:196608guaranteed crossings, no false
misses, no WebGPU errors; median118/p95174/max359field evaluations. Canonical
256x192 with1024ceiling: no false misses, median171/p95231/max854. These counts
precede the broad-step admission optimization and are NOT GPU time or FPS.
After admission, the same production512x384 gate still has no misses/errors,
with median40/p9568/max251field evaluations and max0.372315m field residual.
Selected production256roots differed up to4.181m along a nearly tangent ray
under the existing5cm field tolerance; this is not centimetre ray-distance
accuracy. Keep actual numeric results, rather than hiding grazing error.

Removing local bounds still fails two production rays even at1024steps. This
negative control demonstrates that simply increasing the old budget is not
the fix. The fixture's status is coverage/error acceptance only; root checks,
materials, secondary shadows, ordinary image, cold pipeline cost, GPU time,
native runtime and worldwide/polar acceptance are separate gates.

Cursor review `planet-streak-material-review-20261027-v1-44083994` timed out
after121.36s without a report or edits; no paid retry. Codex Laplace found the
directional/spatial double-reduction bug; the coordinator fixed it and executed
the actual-loop regression plus unsafe mutation. Final scoped belt/kind/budget
review found no additional blocker; source/math only, no worker runtime claim.
The worker was closed. No live agents remain.

Final full Node suite:2029total/2014PASS/15skip/0fail,41.098s. Cargo offline
check returned0/52warnings; assembly also passes. Existing native runtime,
fine source production and frame performance remain unverified here.

Orbit10000km/256x192:49072guaranteed crossings, no misses/errors; median17/
p9529/max450field evaluations. Existing distance-relative tolerance yields
up to14.892m field residual/17.789m along-ray error in selected roots, not a
metre-accuracy claim from orbit. The image/material gate is separate.

## Ordinary Runtime Is NOT Accepted

Local build125.6s, revision09aaf7b5381ebfc178d4d37973e7246fbce8d5e3,
app.f9d8cc04c3.js/character.5af082dd15.js, built13:02:52.587Z. Build metadata
is dirty=true because the geographic QA/evidence changed during the build;
production shader sources were already committed. Do not label it a clean
release or alter that manifest to hide its state.

The existing ordinary Earth Alps tab executes this bundle. Trace compiled
13720ms; directPrepare started13:03:46.015Z and was still pending when Boot
core passes elapsed226.3s. It finally completed263819ms at13:08:09.836Z;
resolve26ms/output127ms, atmosphere started13:08:09.990Z and was still pending
at Boot365.1s. This fails cold-loading acceptance. No completed
ordinary image, ready atmosphere or frame-time/FPS acceptance. Do NOT promote
this candidate to main just because the dedicated ray fixture passes. Public
7ed5a94c remains unchanged; no new deployment or Telegram cards were sent.
Do not reload/navigate the compiling tab to run more fixtures. Preserve its
handle until the driver settles, then record its actual final stage timings.
The next architecture step must isolate primary visibility/sky integration
work rather than merely move the same huge dependency closure to atmosphere.

Reproduce with the existing trusted server, without opening another server:
`node tools/stage-point-field-qa.mjs`, then
`https://localhost:4173/tests/planet-wide-rays-gpu.html`.
Ordinary hashed bundles require a clean `npm run build`; staging QA sources
does not update the actual game's production bundle.
