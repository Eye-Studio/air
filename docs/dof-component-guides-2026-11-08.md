# Per-Lens Optical Component Guides

## Implementation

The prior low-sample rejection established that composed HDR plus primary CoC
does not describe reflected light. This milestone keeps actual per-lens base
and planar reflected contributions separate through accumulation, guide
generation, filtering and additive reconstruction. It does not make the final
bokeh image or runtime budget accepted. The full project goal remains open.

`shaders/webgpu/specular-planar-sources.mjs` now accepts the strictly boolean
`includeSecondaryGuides` option. Omitted/false output is byte-exact with the
previous authenticated64B WGSL and manifest. True produces96B/six vec4 rows:
the original four rows plus mirrored secondary normal/secondary hit distance
and secondary roughness/emission/packed flags/sphere ID. The input remains the
readonly canonical384B record. Only the certified finite-plane branch writes
the two added rows; all six rows clear before record access. Max scratch is
128x128x96=1,572,864 bytes. No ordinary/native bank registration changes.

`rhi/webgpu-planar-optical-layers.mjs` is an isolated exporter, not an activated
runtime graph. After each shaded continuation tile, before record-slot reuse,
it probes actual Specular and Glossy records and publishes base/reflection RGB,
reflection Hit0/Hit2 and explicit status. Output buffer binding15 is explicit;
it is not incorrectly bound as slot0. The reflected normal is the secondary
normal mirrored about the certified primary plane. Its Hit0 distance is the
virtual radial depth, not the secondary leg distance. Its material/class data
comes from the secondary surface, not the floor.

Unsupported/Glossy-applied paths remain composed in base with explicit status,
and reflection RGB zero. A zero contribution with no certified source carries
a miss guide; it is still an actual zero-valued sample, not absent demand.
Absent demand clears all outputs before record reads. Source alpha remains
metadata, never optical opacity or a sample count.

`tools/optical-low-sample-gpu.mjs` has an opt-in sixth argument `planar`.
It accumulates separate physical RGB/M2 and normal/depth/class distributions
using the existing canonical moments kernel, filters each with its own guide,
then `shaders/webgpu/optical-layer-sum.mjs` adds RGB. Equal positive integer
sample counts are required; counts are not blended like alpha. The original
composed physical mean remains independently captured and unchanged.

The producer's preparation is32 physical samples followed by3/4 combined-guide
filter passes; the new two-layer filter/sum chain is not separately warmed.
The spatial capture retains the last proxy (reflection), not the transient base
proxy. Do not interpret that artifact as a combined-HDR proxy or a full capture
of both bootstrap stages. Source-specific physical means/guides are all retained.

## Actual GPU Evidence

Two bounded serialized D3D12/RTX3060Ti executions,512x320 downward Lab view,
4/8 samples,48,000 selected pixels. Actual17 transport shaders, physical RGB,
primary guides and composed moments remain byte-exact with the previous radial
capture. Added readonly probes did not change physical shading.

All per-sample component RGB, reflection Hit0/Hit2/status, accumulated four-plane
component moments, filtered sum, image PNG and exact executed WGSL are retained:

- `docs/evidence/optical-component-empirical-20261108/downward`:190 artifacts,
  89 new blobs/22,555,098 stored bytes, plus authenticated prior references.
- `docs/evidence/optical-component-spatial-20261108/downward`:193 artifacts,
  91 new blobs/23,845,614 stored bytes, plus authenticated prior references.

The separate roots keep each retention operation within the unchanged512MiB
raw-input budget. The initial combined retention hit that guard and was not
promoted. No budget was raised. Many blobs overlap between these roots.

Independent batch reduction reproduces each layer's RGB mean/M2, normalized
normal mean, log optical depth, CoC and class fractions from every actual4/8
sample. Across the12 empirical samples:443,335 certified witnesses,
38,615 reflected-character witnesses, and only8 sphere witnesses in this close
downward view. This is NOT broad sphere-image acceptance. Max primary/virtual
distance difference is73.3543m. Per-sample base+reflection matches canonical
composed F16 radiance within its explicit rounding bound; unsupported paths
have exactly zero reflected component. No canonical-source mismatch status4.

At pixel[412,149],4-sample primary CoC mean is5.4061px versus reflected19.6254px;
reflected emission coverage is.25. The secondary normal/class guide is not the
primary plane guide. This validates the representation difference, not image
convergence or a statistical confidence estimate.

| Reconstruction | 4-sample full-HDR RMSE | 8-sample full-HDR RMSE |
| --- | --- | --- |
| Raw composed physical mean | 1.429378 | 1.027537 |
| Separate layers, empirical uncertainty | 1.269648 | .871269 |
| Separate layers, spatial proxy | 1.271432 | .863613 |

Empirical per-layer red sum loss is~.41%/.66%, smaller than the earlier combined
spatial filter's~4.96%/1.99%. The spatial per-layer variant still loses~3.39%/2.42%.
Worst HDR error remains about43.5/22.7. Manual inspection of actual PNGs still
shows reflected-emitter grain and a physical/post boundary. Neither variant
passes final quality. The finite64-sample reference is not converged truth.

Trace+export+moments components are~14.5/28.8ms for4/8 empirical samples, with
~.46/.39ms two-layer filtering/sum in this capture. These include readonly
exports and three moment accumulations. They exclude fallback generation,
readback/copies, host/presentation and other game work. No steady A/B/A, whole
frame FPS, cold compilation or speedup is claimed. Cost admission remains FAIL.

## Validation And Ownership

`tests/specular-planar-guide.test.mjs` authenticates prior default WGSL/manifest,
checks the optional ABI, clear-before-read/certification and actual generated
normal/material expressions. `tests/optical-component-evidence.test.mjs`
authenticates every artifact, independently verifies both component moment
streams, physical-source invariance, positive partition, virtual geometry and
additive count contract. No green execution result is used as an image pass.
It also regenerates the actual compact/Glossy WGSL from current factories and
recomputes new image RMSE/max, alpha and energy sums from retained HDR buffers.

Validation: full Node5295pass/38skip/0fail,111.9s; subsequently strengthened
component receipt6/6 includes the two added source/metric checks. Shared Pro
assembly passes. The initial full run failed only the old receipt's blanket
host-source equality after the optional factory extension. That historical
comparison now pins the exact old/current host revisions and still compares
the default generated WGSL and manifest exactly; unknown drift rejects.
Historical artifacts were not rewritten or relabelled current GPU executions.
No new web build, native bank build, ordinary browser or native image run.

The first GPU attempt failed due to a JS `records` shadow/TDZ in the producer;
the second failed validation because the new exporter initially used binding0
instead of15. Both terminated and were corrected before the two successful
captures. Failed runs are not relabelled passed.

Post-capture review also corrected scratch retirement: a rejected queue fence
no longer authorizes destruction. Disposal immediately closes encoding, retains
buffers on rejected fences and permits retry; destruction attempts every owned
buffer and retries only failures. Strict mock tests cover these paths and all
borrowed-resource preservation. Executed shader bytes are unchanged by this
host-only cleanup correction; the failed-fence path is mock-tested, not a real
device-failure GPU claim.

## Next Work And Limits

No runtime activation/deployment or ordinary browser/native/XR image acceptance.
Default sparse gather still produces the user's ghost contours. Do not promote
this noisy low-sample candidate merely because its representation is correct.

The remaining reflected lamp signal has sparse visibility/emission coverage;
separate guide depth alone does not provide missing samples or energy-safe
reconstruction. Next investigate coverage/conditional radiance or analytic
emitter aperture footprint using these actual secondary attributes, rather
than tuning combined-HDR variance gains or enabling64 whole-scene samples.
Curved/rough/refractive and nested optical paths remain explicitly unsupported
by this finite single-plane source representation.
