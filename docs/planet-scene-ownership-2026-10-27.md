# Planetary Relief Scene Ownership

## Implementation

- `env/browser/scene-location.js`: ordinary Earth (including Rocket) and Orbit
  request the same global/fine/point relief capability by default. Explicit
  global/fine/point URL disable controls remain supported. Lab stays excluded.
  Lake still uses its authored basin; merging that basin into the geographic
  planetary field is OPEN, not solved by silently changing its support radius.
- `env/browser/app.js`: Rocket uses the existing initial geographic mesh and
  shared radial field to place its mission anchor. The mission's separate Jolt
  contact pad and plume ground radius remain fixed to that initial support.
  Do not run the actor relief migration owner against Rocket: that transaction
  only knows spheres/boxes, not the live flight/contact frame. The independent
  protected camera owner still streams remote relief while Rocket flies.
- Orbit adopts the verified overview payload before starting camera demand.
  It has no planetary ground actors (its torus owns shell collisions), so its
  camera owner uses `protectPrimary:false`. This permits whole-field fine/point
  replacement, including near the nominal surface spawn coordinate, without
  inventing an actor-protection rectangle on Earth. Ground scenes retain the
  default `true` and existing exact actor/Jolt protection.
- `engine/terrain/relief-camera-residency.mjs` retains serial cancellation,
  generation checks, GPU commit/rollback and disposal in both policies. Only
  the field composition/interest changes. `env/browser/global-relief.mjs`
  forwards the explicit boolean; no packet/shader ABI is changed.
- Existing planetary imagery material/atlas stays in use. Rocket is already
  normalized to Earth; both Earth and Orbit receive the detailed photo pack,
  not another plane.

## Evidence

Focused scene policy/camera/host tests: 18 PASS. They execute the actual boot
initialization block with fake IO/RHI, verify upload-before-camera ordering,
retained Earth owner, close/failure behavior, overview-to-fine acquisition,
actorless point publication, polar restoration and existing protected behavior.
These are host/data tests, NOT GPU/image/performance acceptance.

Full Node suite with the actual Naga validator: 2126 total / 2125 PASS /
1 skipped / 0 failures, 53.096s. This checkout includes the preserved unrelated
Swiss candidate tests. Production shader assembly passes; no shader equations
or ABI changed in this scene-ownership patch.

Offline native check passes9.32s/52 existing warnings (not native execution).
Final local production build passes142.4s, app.4e79a31a13.js,
character.bc3a6d4d0e.js/styles.be87a848e6.css, dirty base7e6d5e09.

Actual intermediate ordinary Orbit (app.0e82b642ec.js, before the final detailed
photo-pack admission) reaches frames and reports the ETOPO overview active.
Its trace10.473s/DirectPrepare68.800s/atmosphere18.443s are actual pipeline
creation observations, not total first-frame cost. GlassPrepare remains live
at20:29Z, so the image is grey behind the actor, NOT accepted. The photo owner
latched an index404 while the final build was replacing served dist; subsequent
trusted HTTPS level6 and column6/95 both return200. This is consistent with a
build/publication race, not proof of its cause or recovered runtime imagery.
Do not rebuild served dist while validating an active page. Final source has
not been reloaded yet; retain this live compiler rather than interrupting it.
Raw intermediate image/AX/45log entries are under
`docs/evidence/planet-scene-ownership-2026-10-27/`. Automated RAF~1005ms and
partial GPU~57ms are NOT a controlled foreground/full-ready FPS acceptance.

## Open Gates

Ordinary new Rocket/Orbit images, errors and performance after this change;
real startup-data failure/retry UX; frozen Rocket pad late-source upgrades;
Lake basin composition; clean release/public delivery; full global detail and
native runtime remain OPEN. Existing Earth captures from the preceding build
must not be presented as verification of these new scene paths.

## Independent Native Source Audit

Codex Plato read-only audit completed; no edits/build/UI/runtime measurements.
Production `native/tools/assemble-shaders.mjs` world profiles omit globalRelief;
its relief-enabled export is diagnostic only. `native/src/gfx/pipelines.rs`
and `scene_buffers.rs` lack binding18 radial packet ownership. Native currently
embeds the fixed `earth-spawn-z14` local mesh from its exporter, not runtime
ETOPO/GLO30 demand. Jolt terrain cannot change after bodies exist without a
world-generation transaction. Native imagery binding5 is a constant256-square
placeholder, `terrain_tile` is disabled, and the global photographic parents
can fall back to solid color on asset failure.

Next coherent native slice: verified local shared ETOPO packet adapter,
binding18 disabled/enabled resource owner and consistent production trace AND
secondary-ray capability. Require actual native GPU readback/disable controls
and ordinary Planet/Rocket/Orbit images before claiming runtime support.
Then add transactional point/Jolt generations and photo residency, not a second
native-only terrain algorithm.
