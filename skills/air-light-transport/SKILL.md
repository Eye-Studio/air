---
name: air-light-transport
description: "Implement or debug lighting, real character shadows, analytic area-light visibility, reflections, refraction, intersections, and ray/path transport in Eye-Studio/air WGSL shaders."
---

# Air Light Transport

Sparse consumed-parent candidate: docs/glass-sparse-parent-2026-10-16.md. Keep
value oracle intact; reset recycled branch tags before sparse writes, exclude
writers from read-only modules.1480GPU cases and exact PNGs do not prove a
foreground performance win; clocks varied and public/platform gates remain open.

Current-root Direct checks: docs/direct-current-root-2026-10-16.md. A removed
record parameter can survive as a BARE diagnostic-call argument, not just field
accesses. Validate actual selected helper/Hit declarations; native-only proof
missed this compile error. Root-aware typed composition ports and full-module
Naga are complementary, neither proves real water geometry or browser FPS.

Indexed direct composition: docs/direct-stored-compose-2026-10-16.md. Keep
water weights/attenuation/order and the newer selected nonwater fast path.
Derive indexed reads from the value oracle; diagnostic buffer aliases belong
in fixtures. Primary GPU success does not validate selected geometry with a
different Hit/launch ABI; review and selected-water acceptance remain open.

Scalar base loads: docs/glass-base-loads-2026-10-16.md. Read marker/count and
selected leg rather than snapshotting528Bbase arrays. Keep bounds/eligibility
before loads and parent/base regions disjoint. Preserve old body goldens via
exact load-only reconstruction; fixture prefix extraction must support scalar
count without assuming an aggregate variable. Native41.53->38.13ms, not10ms.

Rejected indexed expansion: docs/glass-stored-expand-experiment-2026-10-16.md.
Direct storage writes improved compose, not expand (GPU41.55->43.28ms). Keep
the writer diagnostic-only; no extra production variant. A write-capable unused
helper still invalidates a read-only WGSL module. Poison reused parent fields
and test nonzero destination indices; identical leg inputs miss input swaps.

Indexed glass compose: docs/glass-stored-compose-2026-10-16.md. Generate storage
access helpers from unchanged value oracles, not full3024B continuation values.
Keep ABI, arithmetic/branch/addition order and tile-local indices. Test both
outer and leg helpers; one-leg/zero-glow fixtures miss glint/parent-index bugs.
Actual Vulkan370tiled +370rich cases and omission negatives pass. Native Orbit
GPU72.62->41.70ms, still overbudget; web/M4/DX12 delivery remains unverified.

Native source alignment: docs/native-orbital-promotion-2026-10-16.md. Primary
native reads primary shaders, not the selected browser worktree. Eleven orbital
functions and three rebased-medium policy calls were promoted without copying
water/native WIP. Actual primary-source DX12/Vulkan numeric checks pass; no
native rendered-image/FPS or shipped parity claim. Preserve authored radius
loader dependencies when eventually replacing primary's existing125m literal.

Orbital wall precision: docs/orbital-wall-precision-2026-10-16.md. Test torus
interior sign from ray-parameter FMA gaps and rationalized section sagitta,
not rounded profile length. Horizontal sections use stable circle roots with
rebased/rationalized discriminants; sign residual magnitudes are NOT distances.
Actual198query cases pass DX12/Vulkan; old-length/no-planar/naive-disc negatives
fail. Rendered scene/FPS and nonhorizontal near-cap coverage remain separate.

Orbital footprint verification: docs/orbital-footprint-grid-2026-10-16.md.
Production tangent-plane ray-cone footprint matches independent perturbed-ray
arc differences in112cases on DX12/Vulkan. No-projection negative fails.
This is numeric evidence, not secondary differential propagation or scene/FPS
acceptance. The bounded Cursor review timed out without a report; no retry.

Do not cull line irradiance before emission multiplication: tiny geometric
weights can produce visible HDR radiance and hard iso-irradiance ovals after
source calibration. Keep the weak tail continuous in ray and raster paths.
Regression/actual GPU evidence: docs/line-light-radiometry.md, Hard Oval section.

Line radiometry: docs/line-light-radiometry.md. Packed line emission is source
radiance; diffuse response includes projected2r/Lambert1pi and a one-lamp bound.
Lab migrated source brightness preserves old far-field illumination; raster
proxy must convert units too. Current model remains finite-line approximation,
not exact cylinder solid angle. Thin-fixture AA remains a separate open issue.

Glass inactive preload: docs/glass-preload-guard-2026-10-10.md. Same exact
<0.5 marker guard now precedes aggregate reads; complete528-byte base stores
and active entry bodies unchanged. Full914/Naga4, paired diagnostic GPU10.94
->9.57ms/expand1.51->0.13,781200RGB exact/errors empty/source review passed.
Clean ordinary/underwater/active-glass local gates passed; not M4/native/full
optics/public acceptance. Marker-only
stores remain unimplemented and require separate poison/reuse GPU controls.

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
