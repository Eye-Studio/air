---
name: air-light-transport
description: "Implement or debug lighting, real character shadows, analytic area-light visibility, reflections, refraction, intersections, and ray/path transport in Eye-Studio/air WGSL shaders."
---

# Air Light Transport

Optional full character surface query: docs/character-full-surface-2026-10-11.md.
Closest t/barycentric/triangle ID from full posed shadow BVH; original material
helper, no proxy or new Hit ABI. Scalar shadows pinned unchanged. Actual GPU
full-triangle oracle PASS; real frame graph/transport performance still open.

Actual GPU pose -> full BVH/shared ray witness:
docs/character-geometry-refit-2026-10-11.md. All94,800triangles/two point emitters,
not proxies; optional GPU-stage admission verified, not finite-area/game/FPS.

Consumed direct-base stores candidate: docs/direct-base-consumed-stores-2026-10-10.md.
Water full160B base unchanged, nonwater only12 consumed f32 words; full816B ABI.
Actual Vulkan poison/3negative plus sampled shaded/status/medium240000RGBpixels
pass; grouped9.31->9.24ms is tiny, not reproducible FPS/M4 acceptance. Private;
do not repeat micro-stores. Whole-Hit copies cannot read unowned members.

Live direct stage diagnosis: docs/direct-live-stage-audit-2026-10-10.md.
Same-owner grouped/split mode preserves full tile commands and quality; shared
UI/idle-only RHI gates pass14focused/full992(oneGPUskip), live same-device
grouped/split/return9.44/9.18/9.31ms/errors[]. Prepare1.57/light2.49/compose0.39ms;
not frozen-image/M4 gain, retain grouped default. Source candidate private only.
Distance-only box shadow extraction remains a hypothesis, not an optimization.

Inactive glass marker-store candidate:
`docs/glass-marker-stores-2026-10-10.md`. Original active optics and ABI preserved;
inactive prepare writes only marker, consumers guard before aggregate reads.
Poison/reused-record GPU positive/negative controls pass; fixed night GPU
8.65 -> 7.93-8.03 ms, glass 1.11 -> 0.39 ms, 270000 RGB exact. Paired active
orbit-near RGB exact/GPU6.68 ->6.16ms; scoped regression accepted. Broader
optics/M4/native runtime gates remain OPEN; private, not public.

Exact sky visibility + live local atmosphere QA:
docs/sky-boolean-visibility-2026-10-10.md. Same biased camera ray now uses
the verified body boolean; no optical/sample changes. Full973/v2 GPU32/native
inferred pipeline/source review PASS. Fixed night image270000 RGB channels
exact/GPU8.65ms UNCHANGED. Not a speedup or M4/public acceptance. Next real
bandwidth candidate is inactive glass prepare marker-only stores, requiring
poison/reuse positive-negative GPU gates; see the newer candidate above.

Selected exact body boolean candidate: docs/gravity-boolean-occlusion-2026-10-10.md.
Unmasked near/far sphere roots can prove solar blockage before nearest terrain;
masked roots require original full terrain/strict ray-floor query. Distance
consumers unchanged. Actual75 GPU records/negative control pass, not scene/FPS.
Fixed Lake A/B GPU10.09ms unchanged,270000 sampled RGB channels exact/errors[];
atmosphere0.39ms does not reproduce costly night views. Keep private, not a
measured speedup. Never use this boolean for finite light bounds.

Glass inactive preload: docs/glass-preload-guard-2026-10-10.md. Same exact
<0.5 marker guard now precedes aggregate reads; complete528-byte base stores
and active entry bodies unchanged. Full914/Naga4, paired diagnostic GPU10.94
->9.57ms/expand1.51->0.13,781200RGB exact/errors empty/source review passed.
Clean ordinary/underwater/active-glass local gates passed; not M4/native/full
optics/public acceptance. Marker-only
stores now have a separate private candidate and poison/reuse GPU controls above.

Direct prepare ownership: docs/direct-prepare-owned-stores-2026-10-10.md.
Release50c37194 writes base always, full water parent, ordinary rayCount+leaf0.
Ordinary rayCount is required by eager select conversion; unused parent fields
may remain poisoned only behind existing mode guards. Same816B ABI/physical
math/sample counts.216Vulkan tiled cases and three omission controls verified;
corrected seeded same-tab GPU11.27->10.88ms/prepare3.01->2.62,102910sampled RGB
exact. Ordinary Lake front/above/lower/full groups checked, not all-scene/M4/
native/100Hz acceptance. Earlier unseeded Lake comparisons are not A/B evidence.
Public HTTPS/build identity is verified; actual public startup remains pending.

Specular sparse color writes: docs/specular-color-store-2026-10-10.md. Guard
before parent access, preserve expand geometry/1024B ABI and tiled ordering.
Actual247Vulkan cases/21tiles and negative control. Seeded browser A/B: group
4.78->2.75ms, GPU17.76->15.73ms,30340sampled RGB pixels exact/errors[]. Local
1280x720/pixelScale2 only, not all-scene/M4/native or full-frame bit equivalence.
Earlier unseeded lab timings were confounded by random spheres, including
glass/direct runs. Never infer controlled percentages or M4 parity from them.

Direct color stores: docs/direct-color-store-2026-10-10.md. Lighting
owns only used leaf colors; that historical release still wrote the complete
prepare record. New prepare ownership is described above.
Same shader, weights and mode/count bounds. Actual216Vulkan cases/18tiles and
executed negative control pass; matched lab GPU20.64->17.89-17.96ms, unchanged
image/settings/errors[]. Local RTX only, not M4/native/all-scene acceptance.

Glass scratch optimization: docs/glass-base-store-2026-10-10.md. Prepare
owns base only; expand fully overwrites consumed parents before lighting and
compose. Keep per-tile stage ordering/guards and test poisoned scratch reuse.
Actual Vulkan370cases/24tiles and negative control verified; local lab GPU
24.31->20.64ms. Not M4, native staged parity or full-scene water acceptance.

Paths are relative to the Air repository. Start with
`shaders/webgpu/ray-pass-manifest.js` to find the active monolithic/pro passes.
Feature/evidence routing: `skills/feature-map.md`.

## Trace The Whole Path

- Geometry: `ray-intersections.js`, `ray-scene.js`, `ray-character.js` under
  `shaders/webgpu/`.
- Lighting: `ray-shadow-local.js`, `ray-shadow-directional.js`,
  `ray-line-lights.js`, `ray-line-light-shading.js`, `ray-shading.js`.
- Pass outputs: `ray-pro-gbuffer.js`, effect entry chunks, and `ray-indirect-entry.js`.
- Raster character and projected shadows: `rhi/character-pass.js`.
- Light selection/packing: `env/browser/app.js`, `rhi/webgpu-scene-buffers.js`.

Identify which implementation produced the pixel before adjusting constants.
Ray-character capsule shadows and raster mesh-projection shadows are distinct
paths. Fixing one does not prove the other works.

## Shadow Contract

1. Establish receiver, occluder, emitter geometry, coordinate space, and ray
   interval. Local-light blockers must lie between receiver and sampled light;
   infinite directional-light tests are not interchangeable.
2. Preserve the posed mesh silhouette when the user requests a real character
   shadow. A capsule, cylinder, static bind pose, or painted blob is not an
   acceptable silent substitute. Keep collision proxies separate.
3. Treat point, finite sphere/disk, and line emitters separately. Partial emitter
   visibility must not be replaced by a hard center-ray rejection. Increasing
   emitter size should change penumbra, not arbitrarily erase the silhouette.
4. Block only the affected light contribution, not unrelated lights or ambient.
   Test two independently switchable lights and overlapping shadows.
5. Use accelerated mesh visibility or another justified mesh-accurate technique.
   Do not add a full triangle loop to every pixel/light/sample without a measured
   cost estimate. A planar projected shadow is limited to that receiver plane.

All-light finite-emitter posed-mesh shadows remain unaccepted. Dense edge/flat
bin trials were too expensive; an edge hierarchy also failed reference agreement.
Read shadow sections of `docs/aa-resolve-review-notes.md` before another prototype.
Keep mesh correctness and GPU/CPU upload cost gates independent.

## Reflection And Glass Contract

Track normal orientation, entry/exit medium, IOR, Fresnel, absorption distance,
and total internal reflection. Distinguish a solid dielectric from a hollow
glass tube with two boundaries. Avoid tint/opacity constants that compensate
for invalid intersections or missing exit surfaces. Check from both sides.

Texture LOD follows UV gradients and transported footprint, not secondary
segment distance alone. Reflection preserves incoming footprint; refraction and
curvature require their own differential treatment. Read
`docs/mip-runtime-review-2026-10-01.md`; accepted footprint math does not establish
integrated mip upload/sampling or full secondary-ray acceptance.

## Ray Versus Path Rendering

Inspect actual bounce loops, sampling PDFs, throughput, emitter sampling, and
history. The baseline `pathIndirect` is a small one-bounce approximation gated
off when line lights exist, not a general path tracer. Do not equate a UI label
with implementation. For a requested physical integrator, define sampling and
energy accounting first, then use a fixed-seed high-sample reference.

## Required Evidence

Use the relevant subset: one/two lights; blocker beyond a local light; small
blocker against a large emitter; animated limbs; floor and raised receiver;
glass inside/outside; monolithic/pro comparison. Record reference images and
frame times with identical settings. Compilation alone cannot validate shadows.
