# Character Ray Subset Demand

## Source Finding

The ordinary browser frame sets `characterInRayScene=false` and draws the actor
through the raster character pass. The only production `traceCharacter` consumer
is guarded by `uCharacterPrimaryVisible`, written from that flag. Nonetheless,
the browser constructed an additional legacy ray triangle subset every frame:
projected-size calculations, sampled triangle transformations, vector objects
and a new Float32Array. The active full CPU BVH or GPU refit packet already owns
the character's actual shadow geometry.

`env/browser/app.js` now separates full shadow preparation from optional legacy
ray preparation. The latter runs only for an explicitly ray-visible character.
No shader, topology, posed raster vertex, material, full BVH, shadow producer or
GPU resource layout changes. Both CPU and GPU shadow routes remain scheduled.
The legacy builder remains available for explicit ray consumers; this is demand
elimination, not mesh simplification, geometric LOD or an estimated FPS gain.

## Checks

`tests/character-ray-demand.test.mjs` executes the actual frame preparation block
with recording API boundaries: ordinary CPU/GPU routes, profiling on/off, hidden
actor and explicitly ray-visible actor. Ordinary frames call neither the subset
builder, projected-size helper nor legacy-only profile helper. Full-shadow and
raster-associated metadata remain available. The explicit consumer still builds
its packet, and the per-frame null initialization prevents stale subsets.

Independent worker's `tests/character-unused-ray-subset.test.mjs` executes actual
scene-buffer and uniform writers with real CPU BVH/GPU plan packets. Present,
absent and restored legacy prefixes retain identical full BVH bytes, offsets,
node counts and GPU-owned region. Uniform differences are limited to legacy
triangle count. Legacy capsules/fallback packing remains covered separately.
Source checks pin the sole ray consumer and full-BVH shadow early branches.
These are real host/packer tests with a mock device, not GPU execution.

Initial full suite2932tests/2898pass/34optional skips/0fail55.390488s completed
before the four worker tests were discovered; those tests have a separate
focused pass. Runtime/bundle/image/performance and release checks are pending.

## LOD Limits

`engine/character/ray-lod.js` does not provide professional mesh simplification:
its reduced subset samples triangles and can leave holes; the dormant proxy is
not an authored silhouette. The host previously clamps its screen size to
160..240px with at least512triangles, so the visible actor does not actually
simplify with distance through this code. Raster still uses the full posed mesh.
Do not re-enable that subset or proxy as a substitute for genuine topology-safe
LOD. Future LOD needs authored/offline simplified index+vertex remaps, skin/UV
and material preservation, per-view projected error/hysteresis and independent
shadow/reflection demand. Offscreen actors can still affect shadows/reflections;
raster culling alone cannot justify dropping the complete actor simulation.

This change removes a specific unused CPU path. It does not solve the remaining
Earth GPU cost, animation skinning cost, native parity, city-scale visibility,
streaming, shader startup, frame generation or the full engine/game objective.
