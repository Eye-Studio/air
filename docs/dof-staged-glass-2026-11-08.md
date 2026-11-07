# Optical Glass And Medium Ownership

## Change

The full goal and the ordinary broken-bokeh screenshot remain open. This step
makes actual glass use the physical primary lens in all five continuation
stages; it does not reconstruct a complete aperture image or enable a default.

`shaders/webgpu/aperture-lens-glass.mjs` accepts only the exact canonical dry
five-stage `GlassCompactPixel` graph: 1104 bytes/pixel, unchanged group2 record
and 16-byte tile ABI. Z dispatch remains 1/1/3/3/1. Lighting and solar lanes each
own a leg; they must not be collapsed to Z0. Group3 carries sequence and demand.

`shaders/webgpu/optical-stage-camera.mjs` now audits the exact
`insideOrbitalTube(uCamPos() - uBodyCenter())` predicate in Glass preparation,
transmission and glint helpers. It decides the optical medium using the actual
lens origin instead. Any extra nominal-camera use in those functions rejects.
Nominal `uCamPos` getter, orbital local frame and planet/relief precision
anchors remain unchanged. No new BRDF, refraction, reflection or attenuation
formula. Unknown cloud consumers and wet/deferred topology remain unsupported.

The common-helper source changed after Glossy's archive. Its historical raw
snapshot remains hash-verified; the existing Glossy evidence test independently
regenerates and requires ALL current Glossy WGSL to match the executed archived
modules exactly. It does not waive generated-source or image equivalence.

## Actual GPU Evidence

`tools/aperture-glass-gpu.mjs` and `tools/helpers/aperture-glass-fixture.mjs`
execute canonical world-enabled primary/Direct plus Glass on local D3D12.
Plain Lab spheres/boxes never set isRing, so a ring-tagged synthetic Gbuffer
would not prove primary glass visibility. This fixture uses the REAL 201km
major-radius, 125m tube-radius geometry and a camera near its inner ceiling,
with authored emissive opaque spheres behind it. Body radius is 1km to keep
the world fixture bounded; this is not Earth-size precision acceptance.

`tools/helpers/glass-cpu-camera-reference.mjs` is a separate supplied-ray
adapter over canonical Glass, not the optical adapter. CPU origin/direction
arrays come from every stored F16 primary lens. Physical helper origins change;
nominal world precision anchors do not. Both banks intentionally consume the
same actual primary hits/Direct HDR; this proves Glass camera transport, not
an independent primary torus-intersection implementation.

96x64, one per-pixel lens sample, diagnostic 1.5m aperture:

- 3487 actual primary tube hits: 2314 physical lens origins inside and 1173
  outside. The test crosses the actual optical medium boundary.
- All 3487 Glass pixels prepare three legs and change transmission direction.
  1987 have nonzero weighted/scaled transmitted leaf radiance.
- Independent CPU-camera reference: maximum RGB error 0.000244140625,
  mean 0.00000001656. Wrong nominal-camera control maximum 1.920166015625.
- Actual Glass contribution versus Direct input maximum 1.0283203125.
- Actual/CPU/wrong use identical geometry/light/precision metadata; poisoned
  records and submission/readback between variants prevent stale/shared writes.
- No validation/device errors. Owned hidden job: 6GiB/120s, 4GiB available-memory
  floor, 256MiB artifacts. Actual run 55.18s including pipeline creation and I/O.
  Uncontrolled-cache pipeline times are NOT game FPS or cold-start guarantees.
- 15 shared Lab/dry-world/overview WGSL modules pass Naga, not native dispatch.

`docs/evidence/aperture-glass-20261108/index.json` pins 41 GPU artifacts,
25 source snapshots and 16 native artifacts. Readback tests recompute HDR
metrics, ray arrays, real primary flags, both media and transmission records.

```text
node --test tests/aperture-lens-glass.test.mjs tests/glass-cpu-camera-reference.test.mjs tests/aperture-glass-evidence.test.mjs tests/aperture-glossy-evidence.test.mjs
```

19 focused tests pass, including unchanged Glossy GPU-source regeneration.
The complete Node suite also exits zero (dot reporter); independent specialist
review found no substantive correctness blocker. All owned GPU/test handles
are terminal. These checks do not change the ordinary/runtime acceptance scope.
Local `tools/aperture-glass-preview.mjs` renders actual/CPU/wrong raw HDR using
one fixed display transform; actual and reference look identical, the negative
control differs. A single sparse per-pixel sample is visibly noisy and is NOT
accepted final bokeh quality. No ordinary browser tool or new deployment.

## Next Acceptance

Bring actual animated character/rigid visibility under the same optical owner;
qualify remaining water/cloud physical legs before claiming those features.
Then one bounded whole-image reconstruction/temporal owner must meet filled
aperture, occlusion, noise, camera motion, memory and frame-time gates. Existing
sparse legacy taps and the user's screenshot are still unaccepted. Do not
repeat successful Glass camera controls or just increase whole-scene samples.
