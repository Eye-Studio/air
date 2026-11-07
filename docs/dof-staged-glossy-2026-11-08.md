# Dry Optical Glossy Continuations

## Scope

The user's rotated screenshot shows separated sphere and shadow copies, not
acceptable filled-aperture defocus. This milestone does NOT fix that ordinary
image or activate another DOF method. It establishes the same physical lens
state through dry rough reflections without carrying unused water branches.
Do not promote this diagnostic graph as the bokeh fix or a measured FPS gain.

## Implementation

- `shaders/webgpu/glossy-dry-compact.mjs`: exact canonical six-stage dry input
  only. Reduces the continuation from 5344 to 1120 bytes/pixel, retaining the
  224-byte base and six 144-byte hit/direction/weight/color samples. Reconstructs
  the canonical opaque lighting leaf transiently. No BRDF, sample direction,
  weight, attenuation, center adaptation or mix arithmetic change.
- Drops the unused water expansion stage. Five stage Z counts are 1/1/5/6/1;
  do not apply the Specular single-lane restriction to Glossy rays or lighting.
- `shaders/webgpu/optical-stage-camera.mjs`: common stored-lens adapter. Reads
  the primary F16 lens from Hit3.zw before continuation/camera access in EVERY
  lane. Requires sequence, tile demand, pixel and lane bounds. Audits physical
  camera legs separately from nominal large-world precision anchors. Unknown
  consumers fail closed; it does not attest primary generation freshness.
- `shaders/webgpu/aperture-lens-glossy.mjs`: dry/non-deferred role wrapper.
  Group2 remains record+16-byte tile; group3 is sequence+uint demand. No new
  runtime registration, ordinary resource allocation or extra primary target.
- Wet water branches, deferred sky and cloud camera consumers are not admitted.
  Shared Specular uses its previously accepted adapter unchanged.

## Reproducible Evidence

`docs/evidence/aperture-glossy-20261108/index.json` pins 80 GPU artifacts,
21 source snapshots and 16 native artifacts (15 WGSL plus manifest).
`tests/aperture-glossy-evidence.test.mjs` independently verifies stored/raw
hashes, exact current generated modules, CPU rays, records and HDR comparisons.
Run with the source/layout tests:

```text
node --test tests/glossy-dry-compact.test.mjs tests/aperture-lens-glossy.test.mjs tests/aperture-glossy-evidence.test.mjs
```

Actual local D3D12, 96x64 Lab, deliberately large 1.5m diagnostic aperture:

- Compact five-stage versus canonical six-stage optical output: byte-exact.
- Independent CPU-camera six-stage reference: maximum RGB difference
  0.0009765625; mean 0.00000020158.
- Wrong stored-camera control: maximum difference 2.75634765625.
- Real rough-reflection contribution relative to Specular input: maximum
  2.75244140625. Primary/Direct/Specular execute before Glossy; input alpha is
  the real packed atmospheric distance, not fabricated display opacity.
- 2417 active pixels exercise all six rough-reflection lanes. Record readback
  proves every active lane writes finite color. isGlossy alone is insufficient:
  nonreflective hits have isGlossy=1 but applyReflection=0 and rayCount=0.
- Separate poisoned original/compact/reference/wrong buffers; submission and
  readback between variants prevent queue writes from invalidating controls.
- No validation/device errors. Owned hidden process: 6GiB job limit, 120s wall,
  4GiB available-memory floor, 256MiB artifact cap. Final run 15.65s total.
- 15 shared Lab/dry-world/relief modules pass Naga. This is NOT native GPU
  execution. Pipeline creation times have uncontrolled caches, not cold-start
  or portability timing guarantees. No frame-time/performance acceptance.

The first record-coverage assertion incorrectly included nonreflective hits;
it failed before acceptance. Corrected to the actual isGlossy AND
applyReflection predicate, then reran the complete GPU matrix. No shader or
image tolerance was changed to pass it.

Integration: 16 focused source/evidence tests pass. Full Node suite: 4702 pass,
38 skip, zero failures (95.13s). Canonical pass assembly also passes; assembly
is not an additional GPU compilation result. Independent specialist review
found no substantive correctness issue in the shared adapter or control banks.

## Remaining Gates

No browser tool was available for ordinary scene acceptance in this session.
No deployment. Final filled-aperture reconstruction, noise/temporal quality,
late character/rigid ownership, Glass/water/cloud transport, whole-game camera
motion, FPS and native/mobile/XR optical dispatch remain open. Next qualify
the remaining physical ray consumers, then one bounded whole-image owner;
do not keep retuning sparse legacy taps or simply raise full-scene samples.
