# Optional Focused Sun Shadow

Historical initial staging record. Current shared host integration and actual
full-forest evidence supersede the unwired statements below:
`forest-cascade-integration-2026-11-09.md` and
`forest-cascade-release-2026-11-09.md`. Native cascade remains unintegrated.

Isolated, unwired candidate, 2026-11-09. No existing file/default/binding edits.
Coordinator owns integration, graphics ABI, pass scheduling and acceptance.

## Cause And Method

Reproduced numerically, NOT as an ordinary rendered image: a 2048 global map
spreads texels over the entire caster/receiver forest. The test's explicit
1000x300x1000 m AABB and Sun [.35,.82,.45] give 0.6872/0.6482 m XY texels.
A separate 1024 near map with 64 m ground interest gives 0.0880/0.0756 m
(7.81x/8.58x density); 96 m gives 0.1319/0.1117 m (5.21x/5.80x).
These are fixture projections, not measured production forest/image quality.

`engine/render/focused-sun-shadow-frame.mjs` exports
`createFocusedSunShadowFrame(options)`. It calls `createStaticSunShadowFrame`
with the FULL far `bounds`, `axes`, `worldSun`, `paddingMeters` (default 2).
Its Z matrix words, light basis, depth range/scale and horizon flag are retained
exactly. Only XY are replaced. Receiver interest is an ordered local AABB
`receiverBounds:{min:[x,y,z],max:[x,y,z]}`, OR `receiverCenter:[x,y,z]` plus
positive `radiusMeters` (an enclosing AABB, not a camera frustum). Include visible
near ground and astronaut height; caller supplies actual view-local interest.
Full bounds must contain receivers as well as every caster. No geometry filter
is implemented or authorized: distant sunward casters still enter the near draw.

`resolution` defaults to 1024, allowed 16..1024. `pcfBorderTexels` defaults to 1,
minimum 1. The XY extent reserves this border, local rounding guard and half a
texel of snap travel BEFORE snapping. Extent does not grow/shrink according to
camera fractional texel phase. Fit works at oblique/grazing Sun without dividing
by elevation; enabled=false at/below local horizon, inherited from the far fit.

XY centers snap to integral light texels relative to the FIXED mesh origin.
This is a world-stationary light grid anchored at that mesh's fixed world point,
not a camera-relative grid or absolute planet-zero phase. Axes/origin must not
follow the camera. For a rebased mesh the coordinator must preserve the original
fixed frame or design an explicit double-precision grid-phase contract first.
Inputs are mesh-local metres in JS doubles; only the final matrix is f32.
No globalF32/global origin is read. Changing Sun or receiver dimensions can
change basis/grid spacing; snapping does not promise stability across those.

## API Handoff

The frame is directly compatible with existing
`createStaticSunShadowPass(device,{resolution:1024})` and its
`encode(encoder,{geometry:ALL_ORIGINAL_DRAWS,frame:nearFrame})`.
Reuse actual 32B position/normal/UV vertex buffers and uint32 index buffers;
never collision proxies. Create a SEPARATE existing depth owner for near:
depth32float, clear 1, less compare, same slope-bias policy. Its additional
1024x1024 allocation is exactly 4 MiB depth storage, excluding tiny uniform and
driver overhead. Do not resize/increase the existing global 2048 map (16 MiB).
This module allocates no GPU resources itself.

`shaders/webgpu/cascaded-sun-shadow.mjs` exports
`createCascadedSunShadowLookupWGSL({includeStaticLookup:true})`. Set false if
the existing static lookup is already composed. It declares NO bindings:

```wgsl
cascadedSunShadowVisibility(farMap, nearMap, farMatrix, nearMatrix,
  localPosition, biasMeters /* vec2f: far, near */,
  sunEnabled, nearEnabled, borderTexels, blendTexels)
```

Both matrices and position use the same fixed mesh-local metre frame. Pass the
frame's PCF border and e.g. blendTexels=8 (both shader-clamped to at least 1).
Weight is smoothstep of the minimum texture-edge distance in texels. It is zero
outside valid near XY/Z coverage and before the complete tap border, then rises
to one over the blend band. The existing four bilinear comparison taps and
metre bias are reused unchanged; no wide blur/contact floor/finite-Sun claim.
Outside near coverage or nearEnabled=false returns FAR visibility, not white.
sunEnabled=false returns 1 without map reads; caller combines Sun on/off and
horizon flag. Missing near maps require a valid inert binding plus false until
the coordinator chooses a binding contract; this helper does not bind resources.
Multiply returned scalar into DIRECT SOLAR contribution ONLY, never ambient,
sky, headlamp or already-composed HDR. Negative receiver bias clamps to zero.

Additional near texture/matrix/parameters and layouts must be coordinated at
integration; existing 144B receiver ABI is NOT changed. Encode both depth maps
before all consuming rigid/grass/character/fog passes. Preserve owner beginFrame,
pending encoder, submission/discard and retirement contracts. One uniform per
owner cannot hold multiple per-view matrices in a single pending submission:
choose a shared receiver union or separate owned slots/maps for independent eyes.
Do not overwrite a published near matrix/map before its consumers are submitted.

## Executing Callers

Browser: `env/browser/forest-world.mjs` combines ground/tree bounds and calls
`rhi.prepareStaticSunShadows`; `env/browser/modules.mjs` exposes existing
frame/depth/receiver factories. `rhi/webgpu.js` collects real rigid geometry
through `rhi/rigid-pro-pass.mjs::shadowGeometry`, owns the global pass and
receiver snapshots. Existing rigid, grass, character and fog consumers use
the static lookup. NONE import this new candidate yet.

Native: `native/src/gfx/renderer.rs` prepares forest via
`NativeRigid::prepare_static` in `native/src/gfx/native_rigid.rs`.
`native/tools/assemble-shaders.mjs` exports the default rigid surface constant,
not a cascaded receiver. No native near/global-map parity is established by this
addition. Shared generic WGSL is not an executed native pass or binding contract.

## Checks And Open Gates

Coordinator actual follow-up: first D3D12 run in
`.air-agents/focused-sun-shadow-draw-20261109` failed its positive timestamp
assertion because the tiny fixture quantized to zero. Preserve that failure.
The subsequent test runner aggregates 64 complete passes and rejects zero
stage durations; actual `.air-agents/focused-sun-shadow-aggregate64-20261109`
passes 12 cases x16727 receivers, GPU/cleanup errors0. Producer-inclusive warm
median1.245184ms aggregate /0.019456ms normalized. Actual module/pipeline
compilation45.01ms. This tiny blocker fixture is NOT the full forest caster
workload, ordinary game FPS or a production-integrated shadow fix.
13 targeted runner tests pass. Raw successful captures plus the failed log are
retained in `docs/evidence/focused-sun-shadow-20261109/gpu.zip` (SHA256
0ca0685d718616e802f9d7529eb6ee4903ca8c771dd37ef1f3e1beb121a7d7ac).
`tests/focused-sun-shadow-gpu-evidence.test.mjs` authenticates every artifact,
recomputes all receiver controls and aggregate timestamps. All production
integration gates below remain; the historical no-GPU paragraph is superseded
only for this isolated runner, not production/native integration.

`node --test tests/focused-sun-shadow.test.mjs`: 9 PASS, 0 fail. CPU f32-like
corner projection, footprint containment including low Sun, bit-identical full
Z, distant ray-aligned caster, snap boundary/subtexel controls, rotated axes,
ignored huge origins/local rejection, 64/96 m density, invalid inputs, smooth
blend boundaries/far fallback, four-tap contact/bias/direct-only contract and
generated-source guards. CPU/source tests do NOT execute WGSL.

Per scope: no GPU run, shader compile/Naga, build, Cargo, full suite, commit,
worker or production wiring. Remaining gates: actual shared-owner near draw,
GPU errors/readback and distant caster omissions; sloped-ground acne/contact and
astronaut/grass/ground image; moving-camera snap/blend transitions; low Sun/off,
stereo and lifecycle; ordinary browser/native integration; matched producer-
inclusive GPU timing and whole-frame performance. No full-image or FPS claim.
