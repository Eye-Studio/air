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

## Reproduce And Remaining Gates
`AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe node --test tests/sky-body-reuse.test.mjs`

`node tools/sky-body-reuse-fixture.mjs --stage` uses the existing server and
stages `/tests/sky-body-reuse-gpu.html` plus `?omit=1`; no new server/process.

Actual game full readiness/image/errors, matched total GPU
cost and native ordinary execution remain separate gates. No measured speedup
or public release is claimed yet. Do not bundle unrelated cooperative/native
WIP or rejected LUT/header candidates into a selective production promotion.
