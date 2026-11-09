# Forest Grass And Authored Ground

## Shared Authoring

`engine/game/forest-ground.mjs` authors a seeded120m-half-extent,2m grid.
Small terrain undulation is bounded by0.18m relative to the base sphere, with
a gradual flat spawn clearing and edge fade. Stable sphere sag avoids subtracting
nearly equal squared-radius values. This is local authored terrain, not satellite
DEM data. The runtime patch owns actual triangle heights/diagonals; grass bases,
tree bases and player spawn query that patch rather than reevaluating a formula.

2500 dry two-blade tufts use10000 triangles in the existing palette. Trees+grass
share one merged62224-triangle/186672-vertex draw. The28800 ground triangles are
rendered through the terrain packet, not duplicated in the ordinary rigid mesh.
`forest-scene.mjs` publishes terrainPatch to the existing renderer and Jolt path.

Native export schema2 includes that same packed terrain field. Rust validates
one enabled field using the shared surface ABI; PlanetScene.terrain_packet routes
it to rendering and the existing Jolt terrain consumer. Schema1 historical captures
remain supported without terrain; they are not evidence of new ground rendering.
Compact build JSON remains within the unchanged2MiB guard (sampled seeds~1.5MB);
mesh~6.72MB stays within16MiB. No native height or grass formula is duplicated.

## Coverage And Cost

Forest opts into terrainExteriorPlanetGround: outside the finite heightfield,
browser Jolt restores its bounded planet-tangent support, then removes it on
re-entry. Both geometry keys, actual collider descriptors and step reporting use
the same coverage condition. Other scenes retain their previous policy. Native
already had coverage-aware exterior support.

Browser forest uses24m enter/30m exit physics interest and an immutable scene
revision. Typical selected interest had109-111 of3264 segment bounds. It still
scans all bounds, and membership changes can rebuild terrain/statics; no measured
CPU/GPU speedup is claimed. Geometry/physics-profile edits require a revision bump.

## Evidence And Limits

Ground helper5tests include1296 exact triangle/query witnesses with rotated and
translated world frames. Actual Jolt tests pass ground ownership, walking,
trunk contacts, unchanged10micrometre translated/rebased stopping checks, exterior
support and continuous480-step exit/return with grounded frames on BOTH sides.
Final physics-focused9tests pass in6.0s. Native forest/export/fog units9pass.

Actual isolated D3D12 raster draws the same ground triangle mesh before vegetation;
solar fog follows.65219 vegetation pixels/83849 ground/14772 sky,160 CPU fog
witnesses, max F16-compose error0.00006093, zero GPU errors/resources after dispose.
Images inspected locally in .air-agents/forest-ground-solar-20261109. This is not
ordinary planet-ground material, browser/native image or FPS acceptance.

Full Node after coverage fix:5998tests/5960pass/38skip/zero failures,126.968s;
subsequent continuous-walking assertion is covered by the focused9-test run.
Local final build141.9s: app.9f2a5462f0.js / character.2262a4f834.js, dirty8f73c61d8
source; trusted HTTPS4173 ground HTML references verified200. Keep source changes
distinct from their current production release. No new ordinary FPS measurement.

Tree geometry shadows and their attenuation of volumetric sunlight are still
REQUIRED, not provided by grass or unshadowed single scattering. An independent
local projection/depth-shader candidate is being prepared; no shadow integration
or final forest realism claim. Full original goal remains ACTIVE.
