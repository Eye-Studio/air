# Split Local And Solar Lighting

## Implementation

`shaders/webgpu/ray-lighting-stage-builder.js` derives two shaders from the
canonical shadeInternal body, not independent hand-maintained lighting formulas.
The unique sunDir boundary separates ambient/headlamp/line-light accumulation
from sun/shadow/cloud color, night-side multiplication and city emission.
The local shader writes interim leaf.color; solar reads it as prior and writes
the finished color. Existing3024/1024-byte records and disjoint12/4-lane ownership
are unchanged. No new buffers or ray samples.

`ray-pass-manifest.js` applies the split to glass/specular tiled graphs BEFORE
reachability pruning. Both now schedule prepare -> expand -> local lighting ->
solar lighting -> compose, using shared stage metadata. RHI readiness waits for
all five pipelines, so no half-lit graph is exposed. Plain/monolithic sources
and raw continuation generators remain unchanged for reference verification.

Emission is computed locally, then solar retains prior. Miss/sky radiance is
deferred to solar to avoid pulling cloud code into local compilation. Sky and
unshaded passthrough REPLACE, not add to, the interim value. Opaque terminal Beer
attenuation occurs once, AFTER solar. Night-side attenuation multiplies prior
local lighting as in the original. Composition's path/primary attenuation is
unchanged. Source boundary/call/attenuation drift and helper collisions reject.

## Evidence

`tests/split-lighting-stage.test.mjs` verifies exact transplanted prefix/tail,
ABI/input immutability, complete stage order, guards, invalid graphs, collisions,
unchanged raw generators and actual pruned dependency separation. Local modules
contain no sunAtmosphereColor/cloudOpticalDepth; solar contains no headlampShadow
or shadeLineLights. Both production phases pass explicit Naga validation.

`tools/split-lighting-fixture.mjs` extracts actual shade/leaf/entry functions.
Deterministic external visibility/lighting inputs isolate accumulation ordering,
emission, sky, passthrough, night/cloud policy and Beer. Generate a fresh
`.air-agents/split-lighting-fixture.json` and serve source root over trusted HTTPS;
open `tests/split-lighting-gpu.html` in the reused tab. Actual Chrome: glass48/
specular12 cases,348 color words, MAX ERROR0 against the unsplit GPU reference;
all other record bits unchanged. Missing-solar controls were independently
executed and rejected. This is NOT physical shadow geometry or scene equivalence.

Full sequential suite with explicit AIR_WGSL_VALIDATOR:1227tests/1226PASS/0FAIL/
1SKIP,44.79s. Assembly11passes and build app.c06a3aa7e6.js passed.
Scoped native runner -SkipRun with existing libclang passed graphics-only app
Cargo/Naga/SPIR-V check and4 native-Jolt probe unit tests. Probe binary/native
game were NOT executed; native still uses monolithic lighting, not this split.

Ordinary Chrome HTTPS4202 Rocket: all base reflection stages ready, actual
textured rocket/world image inspected, errors[]. Glass local20.182s/solar24.235s;
specular local19.870s/solar25.545s. Earlier unsplit observations82.176s/77.307s
are not a controlled cache/clock A/B, so no causal speedup ratio is claimed.
DirectLighting79.760s still blocks first scene readiness. HUD remains around1Hz;
neither good foreground FPS nor a fast overall startup is accepted.

## Review And Remaining Work

Cursor split-lighting-stage-tests-20261025-v1-7fb072d1 timed out180.644s/exit1,
one allowed test file/no violations/no paid retry. Coordinator reviewed and
integrated that file after fixing VM cross-realm assertions, scoped mutations,
and updating the early-sky expectation to the required deferred-sky policy.
Codex Boole read-only clean-tree review found no actionable correctness issue;
closed after review. Neither worker ran runtime acceptance.

Next apply the same canonical split to Direct (first-frame bottleneck), then
decompose remaining expensive shadow/light families as measured. Do not infer
all shaders are small/fast from this split, lower sampling quality, or declare
native/platform parity. Active-glass close-up, matched full-scene A/B and
foreground frame costs remain separate gates. Full original goal stays active.
