# Sky Body Query Reuse

## Shared Change
`shaders/webgpu/ray-sky.js:getSkyColorInternal` already computes the nearest
body root for sky/star visibility. Its atmosphere call used to repeat the
identical `intersectGravityBody(uCamPos()+localUp*SURFACE_RAY_BIAS,rd)` inside
`integrateAtmosphereSegment`. Pass the existing root as maxDist with
traceBody=false instead. Positive roots clip the same path; zero/negative roots
remain unbounded. A root before the atmospheric entry still returns zero.

No sample count, density, phase, extinction, radiance, occlusion query policy,
coordinate system, resource, uniform ABI, quality setting or pass was added or
removed. Browser and native consume the same canonical WGSL. The diffuse sky
and bounded surface call retain their original behavior. Optional SkyView LUT
and cooperative factory anchors were updated to recognize the new call; these
remain opt-in and are not enabled by this change.

## Evidence
- Codex shader reviewer Carver found the exact repeated query in generated
  DirectPrepare and SpecularSolarLighting; read-only scope, no GPU/build work.
- Actual Naga accepted default shared dry Direct/Glass/Specular/Atmosphere plus
  both numerical fixture modules. Focused24tests passed before suite repairs.
- Real RTX3060Ti GPU:38 cases/152 bit-identical output-channel comparisons,
  exactly36 fewer instrumented body calls, errors[]. Includes positive roots,
  misses, zero/tiny roots, before-entry clipping, disabled/empty atmosphere,
  surface/low-altitude/orbital origins and blocked/unblocked solar inputs.
- Missing-clip negative control FAILS at0.1/0.001/0/channel0 as required.
  Raw outputs: `evidence/sky-body-reuse-2026-10-29/gpu-{pass,omit}.txt`.
- Fixture extracts actual canonical sky and atmosphere but controls external
  body/shell/shadow inputs. It does NOT prove real terrain integration, whole
  image equivalence, native execution, startup or FPS improvement.
- Full Node suite2331PASS/24skip/2355total,0fail,50.193s after fixture/projection
  compatibility repairs; no historical hashes were repinned.
- Production build passed96.2s: app.287f4357de.js, revision2e917ec5 with these
  local changes and documented unrelated inactive WIP. It is NOT a clean public
  release artifact; do not promote the complete working tree.
- Historical reflection emitter hashes stay pinned: a strict independently
  tested projection reverses ONLY this exact call/comment for that old oracle.
  The dynamic-loop candidate helper now permits an unused wrapper to be pruned;
  the sample-count candidate itself is NOT enabled.

## Actual Local Game Pair
The same fixed Earth view completed on app.287f4357de:1577x1221/four prepared
WorldCover layers/GLO30/Jolt, demanded atmosphere/reflections ready, scoped
current-bundle errors[]. Manual240-frame burst/120retained GPU samples gives
42.467328ms median/p9543.2603136 versus baseline56.229888ms/p9556.9606144.
Total GPU cost fell24.48%; Prepare27.099136->13.369344ms. Trace6.815744ms,
atmosphere10.551296ms and solar visibility2.424832ms match the baseline medians.
Clocks were P0/1905..1920/7001 during the burst; static ROI2193000decoded JPEG
channels are identical. Raw `evidence/sky-body-reuse-2026-10-29/{burst.json,
full-ready.*,compile-events.json,errors.json,image-comparison.json,clocks.txt}`.

This is a local bounded GPU observation, NOT foreground/browser FPS, public
performance, universal-view acceptance or a proven compiler speedup. Startup
still takes minutes. The measured tree also has unrelated inactive candidates
and a branch-only solar any-hit policy; any release must retain the current
public policy and promote ONLY the reviewed root-reuse change plus compatible
tests/knowledge, then validate that clean artifact/public runtime separately.
Both original live compilers are terminal, and the latest view returned to menu.

## Reproduce And Remaining Gates
`AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe node --test tests/sky-body-reuse.test.mjs`

`node tools/sky-body-reuse-fixture.mjs --stage` uses the existing server and
stages `/tests/sky-body-reuse-gpu.html` plus `?omit=1`; no new server/process.

Selective13b delivery and ordinary public Earth image/full readiness/menu exit
are now verified: docs/sky-body-root-release-2026-10-29.md. Public/foreground
performance, other views and native ordinary execution remain separate gates.
Do not bundle unrelated cooperative/native
WIP or rejected LUT/header candidates into a selective production promotion.

## Rejected Primary-Miss Inference
Read-only Codex shader reviewer Popper checked all live getPrimarySkyColor
callers: monolithic render, shade entry, full/compact Direct prepare and deferred
atmosphere are MISS-guarded. Dormant Pro sample has the same guard but is not
admitted by the manifest. This does NOT authorize deleting the remaining view
query: Pro Trace originates at uCamPos(), while the sky uses
uCamPos()+localUp*SURFACE_RAY_BIAS (2m); monolithic DOF may also use a lens offset.
Terrain footprint masking and origin-dependent minimum t make these different
queries. No numerical equivalence or safe restricted domain was established.

gbufHit0.w owns MISS, not gbufHit1 colour; later raster replacement is not a
certificate for the biased sky ray. The root controls stars/sun visibility and
atmospheric clipping; cloud/solar queries are separate owners. Keep canonical
behavior unless the EXACT origin/direction result is available or a new method
has independent numerical/image/cost acceptance. No shortcut was implemented,
no GPU experiment launched and no benefit claimed from this review.
