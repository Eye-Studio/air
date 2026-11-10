# HDR Sharpening Anti-Ringing

## Actual Cause In The Post Chain

The separate WebGPU Post sharpening option defaults to35%. Unlike the final
cubic reconstruction, its four-neighbor unsharp kernel had no local-range
limiter. With finite background2 and one adjacent source432, the old expression
`max(center + (center-blur)*.35*1.35, 0)` yields0 from an unconstrained -48.79375.
It therefore creates dark source rims BEFORE final AA/upscale, without DOF or
nonfinite input. The earlier blit infinity repair cannot remove valid black
pixels already authored by this pass.

`shaders/webgpu/post.js` now bounds the sharpened RGB to the local per-channel
minimum/maximum of center and the SAME four neighbors. HDR values above1 remain
valid, positive detail gain remains available within that neighborhood, and no
display-white ceiling is introduced. Flat fields/linear ramps remain unchanged.
No extra samples, textures, bindings, uniform fields, passes or settings.
Browser and native export consume the same factory; native-window execution
has not been requalified merely by changing the shared source.

## Actual End-To-End GPU Evidence

`tools/bright-source-presentation-gpu.mjs ... post` executes the FULL actual
`postMain` at35%, DOF/MB/history disabled, then real blit AA/upscale. All source
values are finite binary16. Cases: disk, line, maximum-finite disk and flat
field, each with linear/cubic reconstruction and AA off/on (16 combinations).

Before child12892 exited0/0.728s; after child10344 exited0/1.023s; no GPU errors.
The finite-disk cubic/AA images were inspected: old dotted dark rim, new none.
Old below-background pixel counts:
`528,220,592,220,1024,1024,1024,1024,528,220,592,220,0,0,0,0`.
After: zero in ALL16 cases. Raw after-post HDR equals the two-tone input exactly;
its highlights stay finite and above display white. Four flat-field display
outputs are byte-identical before/after. This is a controlled post-chain proof,
not an observation of the user's exact settings or a game FPS measurement.

`tools/pack-bright-source-presentation-evidence.mjs ... post` independently
authenticates the208B post packet, raw inputs/post/output data, actual factories
and generated WGSL. The default older infinity-evidence mode is unchanged.
Seven independent source/CPU tests cover no new loads/bindings, negative
undershoot, HDR retention, flat/ramp identity and retained midtone sharpening.
Tests also reject rehashed false post output. Archive:
`evidence/sharpen-local-range-20261110/gpu.zip`,85870bytes,
SHA256 `1e6c32c23ecb0266433108e3a29824318ea533e8f9822c09b3c674a31f658f8d`.

## Original User Frame

The user still sees the Sun rim after f8e99a042 and reports no visible blur.
They were asked to disable ONLY System -> Post-processing -> Sharpening as a
direct A/B check. Do not substitute the unrelated zero-coverage DOF correction
or treat the final blit repair as acceptance of this still-open user frame.
This source fix removes a demonstrated finite-radiance mechanism matching both
Sun and lab sources; user-view acceptance remains separate from delivery.

## Release Checks

Clean selected full suite:3522tests/3480passed/42skipped/0failed,54.462s.
The initial run had one historical admission-control hash failure because the
post source intentionally changed. `tests/helpers/sharpen-source-revision.mjs`
reconstructs ONLY the exact reviewed before/after rgba16float kernel revision;
original historical hashes remain untouched and unrelated drift rejects.
The final full run includes this reversal test. Root focused sixteen tests
also pass; this is not a newly claimed full research-tree suite.

Subsequent full research-tree suite53738 completed with6704tests/6666passed/
38skipped/0failed in286.275s. Five historical optical source comparisons needed
exact reviewed inverses for presentation bounds, zero-coverage DOF and the
sharpening clamp. `tests/helpers/optics-safety-source-revision.mjs` preserves
original archive pins, authenticates whole factories/function bodies and rejects
unrelated factory drift. This is historical compatibility, not re-execution of
those old native/GPU recordings. Actual new sharpening execution is above.

## Delivery

Selected runtime542ed8b4537fd26886913984f307f10ce4cbd584 built clean in113.6s:
local app.bab896f7cc.js, unchanged character/styles. Main pushed once. Existing
LAN4173 server now passes independent trusted HTTPS checks for this revision,
both pages, five bundles and four UI assets. Bundles precede HTML, build-info
last; old immutable bundles/assets retained and browser tabs untouched.
Receipt: `evidence/sharpen-local-range-20261110/local-delivery.json`.
Deploy42864736261 completed successfully for542ed8b4537fd26886913984f307f10ce4cbd584.
Independent public trusted-HTTPS verification passed for the revision, pages,
bundles and UI assets; public app.df324b942e.js. Receipt:
`evidence/sharpen-local-range-20261110/public-delivery.json`.
User deferred the settings A/B; original-view confirmation remains pending.
