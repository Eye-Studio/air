# Planet Photo Grid And Admission Recovery

## Scope

The requested target is the planet itself: a shared radial terrain/collision
field with geographic photos on its material, refined as the camera approaches.
An isolated flat patch, a provider preview, or one high-resolution country does
not satisfy whole-planet terrain/photo streaming. Regional sources may improve
covered areas; they must retain the global parents elsewhere.

The preceding clarification-only goal turn was NO PROGRESS. This checkpoint
changes the ordinary planetary loader/planner, not another demo scene.

## Implementation And Invariants

- `engine/world/planet-imagery-grid.mjs` owns the source-independent, north-first
  2:1 ERP output grid, levels0..20, canonical longitude wrapping, half-open
  interior edges and clamped pole rows. Addresses do not claim available data.
- `engine/world/worldcover-source.mjs` delegates output addresses to that grid
  while preserving its8..14 preparation limit and actual[-60,83) source domain.
- `engine/world/detail-imagery-plan.mjs` uses the common grid instead of an ESA
  source API. The same1024atlas, eight-layer/coarse-to-fine residency and
  parent-plan publication support other finer/polar providers when real assets
  exist. No geometry, shader, collider, source coverage or GPU ABI is added.
- `env/browser/planet-detail-imagery.mjs` accepts explicit source metadata;
  `planet-imagery.mjs` reports that source/resolution/license rather than falsely
  labeling every photo as ESA10m. Default ESA inputs and PNG/SHA checks remain.
- `env/browser/streamed-detail-imagery.mjs` treats verified429/busy as admission
  backpressure. It waits3..30seconds (bounded Retry-After), inside the existing
  210second view job, before checking again. Root/key/status checks still apply.
  Camera/lifetime cancellation aborts the same job.502failed cooks are NOT
  automatically retried. Stable views keep one job, not a request each frame.
- `Dockerfile.world-data` includes the new common module in the recursive
  cooker/runtime import closure.
- `tools/terrain-release-assets.mjs` excludes the unintegrated Swiss candidate
  until a verified release manifest exists; copying assets must not silently
  publish raw provider ranges or claim that candidate as planetary coverage.

## Evidence

Focused tests execute the real browser host/planner/loader with controlled IO:
all-hemisphere/polar/seam addresses; unchanged ESA keys; finer z18 provider
through parent-first planetary publication with correct provenance; busy ->
preparing -> ready; invalid busy identity/status; bounded Retry-After;
cancellation; no automatic failed-cook retry;100frames retaining one busy job.
These fixtures prove host behavior, not actual finer imagery or GPU quality.

Reproduce:

```text
node --test tests/planet-imagery-grid.test.mjs tests/planet-detail-host.test.mjs tests/streamed-detail-imagery.test.mjs tests/point-relief-deployment.test.mjs
npm test
node native/tools/validate-pro-passes.mjs
npm run build
```

Initial full Node run found a missing Docker copy of the new grid module. The
production-closure test failed explicitly; the Docker copy was corrected and
its two deployment tests then passed. Assembly also passed; this is NOT GPU
pipeline validation. Final full-suite/build/runtime results are recorded below
after execution, not inferred from these narrower gates.

Final full Node suite:2082total/2067pass/15skip/0fail,41.950seconds, including
real30second busy-timer cancellation after20ms. Independent Codex Bohr review
found no scoped429/cancellation bug; continuous busy deadline exhaustion is
still not separately time-accelerated in tests. Worker closed after review.

`npm run build` completed147.0seconds, app.ba0800b601.js,
character.49fa8562a6.js, built2026-10-27T17:02:22.248Z. This is an explicitly
DIRTY local build at basea85ae698, not a clean/public release: unrelated Swiss
candidate files/dependency remain uncommitted. The later Swiss release-exclusion
filter was checked by tests but was not yet applied to this built directory.
Do not use the strict clean-release verifier to bless this local candidate.

Ordinary scene in the existing Chrome tab:
`/ground/?scene=earth&spawnLat=35.68&spawnLon=139.76&geoLat=35.68&geoLon=139.76&geoHeight=4500&geoSun=1&framePerf=1&gpuPassPerf=1`.
The real Tokyo city/river photo covers the planetary material, with four ESA
LOD12layers. Actor GLO30terrain/16/5116/869 and Jolt14.3m/waits0 are active;
atmosphere ready, reflections still compiling, application console errors[].
Trusted local HTTPS returns actual1052676byte point asset with SHA256
b90ffd5b841cfe0a534fc52504af4f6eb708267b64d4249be2364bd28cc7d44a.
All four real photo metadata/PNG responses also pass trusted HTTPS size/SHA:
12/7275/1235,12/7275/1236,12/7276/1235,12/7276/1236,total2043512bytes.
This is ordinary generic geographic acquisition, not a new hardcoded region.

Captured settings: pixel divisor2, upscaler/AA ON, DOF OFF, temporal50%,
motion blur35%. Image remains soft and is NOT quality accepted. Actual
compilation is unacceptable: trace10.092s/directPrepare207.754s/atmosphere93.077s/
directLighting29.571s/directSolarVisibility25.159s/directSolarLighting18.585s.
AutomatedRAF~1005ms and mixed-readyGPU~87..99ms are NOT controlled foreground
FPS or a speedup. Evidence: `docs/evidence/planet-photo-grid-2026-10-27/`.
No native GPU/runtime or Docker-image execution was performed this checkpoint.
Code checkpoint9e10df7f is pushed to the working branch, not main/production.
After capture, exited normally to the existing game menu to stop future scene
work; no extra tab/server/native restart or forced Chrome reload was used.

## Open Limits And Next Work

Global parents remain NASA500m/ETOPO60arcseconds, actual finer data remains
bounded/on demand, and polar detailed source coverage is not invented. Swiss
discovery/cooking files remain a separate unfinished candidate, not attached
to the planet or a solution for the whole globe. No new public release yet.

Independent Codex source audit found a separate DEM bootstrap dependency:
`createPlanetReliefStream` and `createPlanetCameraRelief` enable point loading
only if the initial relief already owns pointField; camera residency also gates
on that ownership. Initial fallback can therefore prevent later GLO30 demand
for the scene. Do NOT remove that guard without a safe first-activation
transaction: authored props/actor support must not be buried by a late coarse
to DSM replacement. This remains OPEN, along with ordinary visual/FPS/native
acceptance and every original full-goal requirement.
