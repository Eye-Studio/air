# Global Surface And Physical Residency

The goal remains the real planetary surface, not a detached plane. This is a
browser opt-in integration checkpoint, not completed detailed global terrain.

## Ordinary Host Integration

`?scene=earth&globalRelief=1` now loads the pinned global ETOPO once before scene
creation. The initial 512m-half-extent, 16m-spacing mesh is sampled from this
same EGM2008 overview; the scene factory places props on it. The global GPU
packet reuses the loaded source, without a second 9.3MB download. Source failure
fails this explicit mode rather than silently placing props on a base sphere.

`env/browser/terrain-stream.js` selects the actual cube-sphere regional stream
for this source. Its existing publication owner validates the GPU packet,
stages an inactive Jolt mesh, commits membership between steps, updates the
rendered patch and only then consumes the candidate. It retains rollback and
rebase deferral. Default Earth still uses the existing Terrarium lattice.

`engine/world/physics-interest.js` is a pure shared policy: source-index arrays,
Euclidean bound distance, inclusive hysteresis and an always-active player.
Ordinary Earth uses enter160m/exit192m. `engine/physics/jolt-body.js` fingerprints
membership and creates sparse dynamic slots, without compacting source indices.
Dormant poses/velocities are preserved, not integrated or terrain-clamped.
Coverage points and occupied footprints include only active physics members.
This is local physical residency, NOT renderer LOD or a full background-world
simulation. Membership changes currently rebuild live bodies, not incremental
insertion/removal. Angular state is not represented by the existing sphere model.

Browser testing found a real startup race: classic boot sometimes called the
ESM global source before imports finished. `env/browser/module-ready.js` now
provides an explicit readiness latch; `modules.mjs` releases it after imports.
Boot waits with scene cancellation and a 30s failure deadline. No GPU starts in
the menu. Production concatenation and raw-index script order both define the
latch before the module entrypoint runs.

## Verification

- `tests/global-terrain-publication.test.mjs`: real permanent ETOPO, ordinary
  browser stream owner, actual GPU packet validation and actual Jolt WASM.
  Twenty sequential 300m reanchors reach6km, beyond the old4km lattice, at
  world translation1e12. Every swap leaves the new fingerprint active without
  another rebuild.90 actual120Hz contact steps after EACH swap settle within
  8mm of the same triangle surface; distant source slot remains unchanged.
  This is solver/host evidence, not GPU rendering of that6km journey.
- `tests/jolt-runtime.test.mjs`: real WASM dormant/active transitions preserve
  original slot2 while slot1 is absent; reactivation resumes saved velocity.
- `tests/physics-interest.test.mjs`, `tests/terrain-physics-interest.test.mjs`:
  boundaries, antipodes,1e12, source identity, coverage and motion ownership.
- `tests/browser-module-ready.test.mjs`: readiness before/after import,
  bounded failure and scene cancellation.
- Full Node suite:1565PASS15skip1580total. Build PASS. No shader code changed.
- Existing local QA tab1570324445: ordinary Earth and global source mode reached
  actual Jolt ownership, waits0, no errors from the corrected bundle. A previous
  bundle's logged missing-module error remains historical and was not ignored.
  Daylight1000m screenshot/state in
  `docs/evidence/global-terrain-publication-2026-10-26/`. Flat brown Sahara at
  this scale is NOT detailed terrain acceptance. Night in-house view remains
  black; that earlier lighting/camera issue is not fixed here. Background1fps
  is throttling evidence, not a foreground performance result. QA restored to
  clean menu; native window/server preserved.

Codex Erdos01a17951-844e-7072-9858-1d641313cff9 implemented only the pure interest
selector/tests; coordinator reviewed, integrated, tested the host/Jolt path and
closed the worker. No new Cursor worker or paid retry was started this turn.

## Remaining

Keep global relief opt-in:18km overview source, not detailed local elevation.
Detailed global tile sources/LOD joins, grazing/seam quality, native global
consumer/photo streaming, foreground performance and full-world physics remain
open. Four permanent NASA500m spawn images are not offline global coverage.
The full project goal and all prior unmet acceptance gates remain active.

## Release

UPDATE: exact public HTTPS/bundle/UI/geography asset verification now PASS.
Actions40374798849 completed SUCCESS, deploy121755520691 finished18:08:32Z.
Tracked public reports are in this milestone's evidence directory. This closes
delivery, not public GPU/image/FPS or detailed geographic quality acceptance.

Runtime d3a4cae8287baf2f8bea84b19e5e5792b65171d8 pushed to main; actual
Actions40374798849 build-push121754807531 observed running on fsaint-vps-2.
This is not public delivery acceptance. Keep the previous verified public
56b0d62d until exact HTTPS revision/bundle/assets verification passes.
Clean local build d3a4cae8: app.ef17e0e032.js, character.3cbf8a5362.js.
