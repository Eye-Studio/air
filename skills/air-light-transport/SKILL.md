---
name: air-light-transport
description: "Implement or debug lighting, real character shadows, analytic area-light visibility, reflections, refraction, intersections, and ray/path transport in Eye-Studio/air WGSL shaders."
---

# Air Light Transport

Compensated profile: docs/orbital-compensated-profile-2026-10-20.md. Integer
significand recovery avoids backend-dependent FMA/twoSum residuals; normal
guards forfeit subnormal compensation. Stored-point tests are NOT original-ray
refinement or permission to lower propagated errors. No default caller.

Bounded glass queue: docs/orbital-glass-worklist-2026-10-20.md. Four emitted
packets + retained internal ray, original opaque query, once-only batch delivery.
748rows EACH Vulkan/DX12 PASS; full-capacity and erased-delivery negatives FAIL.
Not renderer-wired; preserve error stalls/residuals, no optical/FPS acceptance.

Pending internal glass event: docs/orbital-internal-continuation-2026-10-20.md.
Shared next-wall/opaque ordering, Beer distance, explicit outgoing/pending/
absorbed/opaque flux.210rows EACH Vulkan/DX12 PASS/drop-pending negativeFAIL;
new raw flux cap1e-4 vs energy2e-7, old tolerances unchanged. Not renderer-wired.

Shared dielectric + curvedpane: docs/orbital-glass-interface-transport-2026-10-19.md.
Explicitmedia/geometricnormal/exactFresnel/Snell/TIR/criticalstatus; panecomposes
nearwall source and returns pendinginternal flux/direction/medium/error, never
dropit. Actual76interface+60pane rows EACH Vulkan/DX12 pass; two negativesfail.
Newfixturefluxscope3e-5 isdeclared, energyunscaled/directions3e-6; nohistorical
tolerancechange. NOTruntimewired. Next firstboundaryidentity/opaqueevents and
boundedpendingcontinuation; do notactivate a2leg substitute losinginternalrays.

Near-wall torus shell primitive: docs/orbital-shell-boundary-kernel-2026-10-19.md.
New resource-free module uses originalray/explicitinnerouterfeature/localframe,
shortmonotone interval + unresolvedstatus/errorestimate. Absolute numerator
terms MUST own cancellation budget, notsmallprofile; reviewcaughtfalsemiss.
94rows EACH actualVulkan/DX12 pass; both oldcutoff/budget negatives fail. NOT
formallycertified/exhaustive/globalintersector or activeproductionglass. Next
integrate boundary/opaqueevents/medium/energy coherently, neverunknown=>clear.

Opaque hoops through orbital glass: docs/orbit-glass-hoop-preservation-2026-10-19.md.
Glass-only resolve wrapper maps1->named2, preservinghoops/excludingglass; direct
traceSceneEx1 stillskipsboth. Nearesthit/material/ABIunchanged. ActualmatchedGPU
uniform/hit0 identical,4210changedRGBpixels; GPUcostessentiallyunchanged. This is
NOT hollow-shell/IOR/TIR completion. Never removeopaquehoops toavoidglassrecursion.

Headlamp lens domain: docs/headlamp-domain-guard.md. Normalized float32 vectors
can dot above1; clamp edgeT[0,1] before fractionalpow, without changing profile
or thresholds. Standalone source/CPU guard plus actual Vulkan/DX12 development
evidence; not full radiometric, compiler-speed or platform acceptance.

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
