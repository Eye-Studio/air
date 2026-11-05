# Pro-Only Character Pipeline Preparation

## Change And Contract

Ordinary browser RHI now passes internal `proOnly:true` to
`EngineCharacterPass.createWebGPUPass`. Mesh upload prepares ONLY the existing
three-MRT `fsPro` pipeline. It no longer creates the unused two-MRT `fsMain`
pipeline or projected-shadow shader/pipeline for this game path: three render
pipeline requests become one. This is eliminated preparation work, not a measured
FPS or cold-start speedup. The actual character BVH shadow producer is untouched.

WGSL, material sampling, visor/fabric opacity, vertex buffers, indexed topology,
512-byte uniforms, winding, depth and MRT formats are unchanged. The selected Pro
pipeline descriptor and draw attachments compare exactly in behavioral tests.
Missing Pro targets reject drawable state BEFORE uploads rather than falling back.
Ready pipelines survive repeat mesh uploads; failed preparation can retry without
rebuilding previously ready pipelines. No cache, shader compiler flag or quality
setting changed. No new graphics setting is exposed.

The standalone factory defaults to `proOnly:false` for existing tools/fixtures;
that compatibility code is not deleted or presented as a game feature. Native
shader consumers are unchanged. This is browser host preparation, not full native
parity, global legacy-code removal or one-second NVIDIA shader compilation.

Presenter marks pending raster characters, and Pro drawView publishes their
output target in both progressive preview and canonical rendering. Therefore this
is removal of unused preparation, not removal of the visible preview character.

## Source And Checks

- `rhi/character-pass.js`: internal admission, one selected pipeline and draw guard.
- `rhi/webgpu.js`: ordinary host opt-in, no settings or shader capability change.
- `tests/character-pro-only.test.mjs`: eight tests, real factory-call VM contract,
  request counts, full descriptor equality, targets/depth/winding/streams, retry.
- `tests/character-opaque-visor.test.mjs`: explicit valid source boundaries, same
  opacity assertion. Old delimiter stopped matching the new shadow condition and
  accidentally included legacy alpha blending; first failing full log retained.

Release selectively ports ONLY these changes onto main d64f8f772. No research
GPU-skinning, integer-star-hash, terrain hierarchy, mesh or native experiments
are included. Main full2970tests/2936passed/34skip/0fail56284.1225ms;
main production build169.9s and offline gl-native check24.01s PASS (52 existing
warnings). Research build119.4s and full3529/3474PASS55skip/0fail67648.5923ms.
Assembly/build/native checks are not actual GPU execution.

Boyle implemented the isolated pass/tests and independently reviewed both current
and selectively ported main host wiring; no blocking findings. Coordinator owns
integration, old test-boundary repair, descriptor-equivalence test and runtime.
Cursor paid-executor breaker remains, no retry or agent-count quota work.

## Actual Browser Scope

Same Chrome3/tab1570325110 and HTTPS16564, no new game tab/window/server.
Exact main-derived private artifact at
`/ground/tests/character-pro-only-20261105-v1/index.html`:
app.bf2d67b206.js SHA256bf2d67b2067baf953507071629bd54831800a49b24a142a32ae48c349bd6ff8f,
character.4a2db084e1.js, CSSbe87a848e6. Ordinary served entrypoint was not replaced;
existing unchanged models/terrain assets are borrowed from the HTTPS root.

Earth rendered the opaque suited character/black visor during optional reflection
preparation and after core readiness; over3000 observed character raster frames,
no console/GPU errors. Camera is partly occluded by a nearby sphere, so this is
NOT acceptance of the full scene composition or every pose/material. No moving
HDR/numeric frame-diff, foreground FPS or cross-adapter guarantee is claimed.

The correct `/ground` route reuses device1, lease1->2 across Earth menu reentry.
First release:19entries/19misses/0hits/0pending. On lease2 all five Specular pass
ready logs round to0ms, confirming compute pipeline reuse, NOT first compilation
or disk persistence across page reload. Render pipeline caching is unchanged.
The earlier `/tests/...` phase QA path intentionally reloads on scene selection
(`scene-menu.js` non-ground compatibility route); repeated lease1 there is NOT
evidence that the canonical document cache is lost or exceeds64entries. No cache
capacity/eviction rewrite justified from those observations.

Lab also rendered the opaque suited actor, reflected spheres and ground shadow;
over6900 observed raster frames, Specular pass present, console/GPU errors[].
Final release: lease3/device1,33entries/33misses/19hits/0pending; same tab Menu.
These rolling observations are not a before/after FPS comparison. Derived
observations/source hashes: docs/evidence/character-pro-only-20261105.json.
## Published Checkpoint

Main source f5005f155de525e88745b13b48252479ff3325d7 published through actual
deployment41957839221, completed SUCCESS. HTTPS verifier checked that exact
revision, landing/game HTML references, all five named bundle contents and four
UI assets. Public app863a1377f3 differs from local obfuscation output; character
4a2db084e1 and CSSbe87a848e6 are unchanged. Receipt:
docs/evidence/character-pro-only-delivery-20261105.json.

SAME Chrome tab then opened ordinary public /ground/, ran Lab: opaque actor,
reflected spheres and ground shadow observed; all five Specular stages ready,
console/GPU errors[]. Returned Menu. Not a before/after FPS, cold-start, full-world
or native acceptance. Subsequent docs-only commits do not replace runtimef500.
