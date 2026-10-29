# Shared Scene Body Query Result

## Change

`shaders/webgpu/ray-scene.js` now returns a local `SceneTraceResult` from
traceOpaqueSceneResult/traceSceneResult: unchanged closest Hit plus the raw
body distance already computed by intersectGravityBodyHit. Existing
traceOpaqueSceneEx/traceSceneEx APIs project .hit and retain their interface.
Water may replace the closest hit without erasing the independently returned
body distance. Sphere/box/character selection, root masks, minimum distances,
terrain solver, material math and original Hit fields are unchanged.

`shaders/webgpu/ray-shading.js` uses that result for glass transmission and
reflection preparation. On scene MISS it no longer repeats the identical body
distance query at exitRo/exitDir or reflOrigin/reflDir. No origin bias or model
class assumption is added. This is stronger than deleting the query based on
MISS: radius0.75 can be rejected by scene material admission while still having
a positive raw body root. That root is retained here.

The new result is local WGSL data, NOT a new GPU buffer/Hit ABI, resource,
setting or platform-specific implementation. Browser and native assemble the
same sources. Actual dry Glass record stride remains1104B in the measured
production fixture. No atmosphere/water quality, sample count, resolution or
requested reflection feature is reduced. The prior rejected primary-MISS
shortcut and spatial/LUT experiments are not enabled by this change.

## Verified Evidence

- Codex source reviewer Galileo identified the conditional redundancy and
  radius0.75 counterexample; coordinator replaced it with a generic returned
  result, not large-body specialization. Codex validator Gauss supplied six
  focused tests; coordinator reviewed and removed mutable HEAD/Git dependency
  by pinning independent baseline8ab5dfddf1add54472133d0746cc2d3ee1e5b754.
- Source tests reconstruct the exact old trace/selection and glass functions,
  pin original Hit/intersection math, wrappers and water ownership. Actual Naga
  validates nine clear/wet/relief Glass/Direct/Specular modules, plus all three
  numerical GPU modules. Assembly/name validation passes separately.
- Real GPU:387cases/23220bit-exact finite field comparisons,144fewer scalar
  queries, unchanged normal-query counts, errors[]. Deliberately zeroing the
  returned distance causes60differences; the positive0.75radius root witness
  is explicitly checked. Actual scene/glass functions and packing run, but
  external roots/materials are controlled: this is NOT real DEM/image/FPS proof.
- Sequential actual dry full-relief GlassPrepare compilation: baseline
 152700.8ms versus result-reuse94550.9ms, errors[]. About38.1% lower in this
  pair. Source hashes/layouts/stride and exact modules retained under
  `evidence/scene-body-query-result-2026-10-29/production-compile*`.
  Driver cache uncontrolled; not universal compile/startup/FPS acceptance.
- Worktree full Node suite before the last two fixture tests:2363PASS/29skip/
 2392total,0fail,58.448s. Historical transport hashes were NOT repinned; a
  strict independently tested inverse restores only this exact routing edit.
  Mutated raw root/water ownership/glass distances fail that inverse.

## Reproduction And Release Gates

```powershell
$env:AIR_WGSL_VALIDATOR='native/target/debug/wgsl-validate.exe'
node --test tests/scene-body-query-result.test.mjs tests/scene-body-query-history.test.mjs tests/scene-body-query-fixture.test.mjs
node tools/scene-body-query-fixture.mjs --stage
node tools/stage-scene-body-compile.mjs
```

Use existing HTTPS4173 and one existing tab. Numeric page is
`/tests/scene-body-query-gpu.html`; standalone compiler reproduction is
`/tests/scene-body-compile-gpu.html`. The first paired measurement used the
same compiler runner under the older diagnostic URL; its already-loaded code
and jobs finished before cleanup, no compiler was restarted.

Clean selective main-based build/test/native validation, ordinary full-ready
image/menu and public publication remain OPEN. Do not ship unrelated dirty
native/cooperative/private files, claim Earth FPS fixed or mark the full goal
complete based on this narrower query/compile result.
