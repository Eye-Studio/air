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
focused pass. Final full suite2936tests/2902pass/34optional skips/0fail53.167506s;
11focused demand/packer/timing tests pass. All pass sources assemble unchanged.
No WGSL/native source was edited; a new native Cargo/runtime claim is not made.

## Actual Browser Witness

Full `npm run build` including prepared-input hooks passes; bundle stage112.7s,
app665cdce12f/character e6e204e115/stylesbe87. The retained local manifest marks
805b956d dirty; do not rewrite it or present it as a clean CI artifact. Immutable
code-only staging at `/tests/character-ray-demand-20261104/` reuses existing
ROOT assets and does not replace normal entrypoints.

Same actual Chrome4/tab1570324723, Lab plus framePerf: old public-code bundle
757da64f35 reports legacy ray subset median0.30ms/p950.54ms over73frames;
candidate665cdce12f reports0.00/0.00 over69frames. Raster actor submitted73/69
frames with zero raster culls, visible actor/shadows retained, no console errors;
menu exit succeeds. Raw DOM, image, script URLs, staging manifest and extracted
numbers are in `docs/evidence/character-ray-demand-2026-11-04/`.

This is a work-elimination witness, NOT matched whole-frame performance evidence:
RAF intervals are about1008ms, baseline overlapped local build/test activity,
animation and prop state were not frozen. Whole-frame CPU/GPU values therefore
cannot be compared as a saving. The subset was small; this does not explain or
solve the remaining dominant Earth GPU/animation/BVH cost. No all-scene image,
native runtime or public release acceptance is established by this smoke test.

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

## Published

Normal Deploy41740012742 SUCCESS forfaa980c0516e507c38fe71fa6a657e1c638227d1:
build-push/deploy passed, isolated world-data-check skipped for non-data changes.
Independent trusted public HTTPS verification confirms the exact clean revision,
built2026-11-03T23:36:06.195Z, app94ee6a5cf1/character e6e204e115/stylesbe87,
landingd91d/00c6 and all four UI asset hashes. Actual same Chrome tab loads the
published app94ee/character e6e20 URLs, menu visible, console errors zero.

Normal local HTTPS4173 now serves the same verified public bytes, not just the
candidate slot. Twelve files validated before publication; immutable collisions
and linked destinations rejected, assets first, mutable entrypoints last. Prior
399runtime's three entrypoints are backed up at
`.local-before-public-faa980c0-20261104/`. Independent local verifier passes exact
revision/content hashes. Source/geodata/server and QA slots unchanged. Receipts
and public browser proof retained beside the local work-elimination witnesses.
This closes delivery, not whole-game FPS, native rendering parity or actual LOD.
