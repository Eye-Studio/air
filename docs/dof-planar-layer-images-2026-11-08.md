# Planar Reflection Layers: Actual Images

## Scope And Decision

This checkpoint moves the preceding virtual-source math into actual colored
reconstruction. It is still NOT an ordinary DOF fix or release. The frozen
Lab images improve, but the downward lamp edge differs from the physical
reference, sampled regions remain grainy and64 physical samples have no frame
budget admission. Motion, native, Earth/atmosphere/water and all method policies
remain open. Do not activate this candidate merely because its RMSE improves.

## Shared Source Representation

`shaders/webgpu/specular-planar-sources.mjs` derives a read-only exporter from
canonical Specular continuation/mix helpers. It reuses the384B records and
publishes64B/pixel in a bounded128x128 tile (1MiB), not the512B diagnostic AOV.
The four vec4 rows contain weighted base/primary distance, weighted reflection/
virtual distance, canonical mixed RGB/status and virtual position/mix weight.

`engine/render/planar-optical-faces.mjs` packs explicit finite geometry-owner
certificates: at most48 faces in3088B, current common render origin, orthonormal
axes, positive extents and explicit signed normal bias/absolute tolerance.
The exporter checks face membership and the actual reflected path using
`planar-optical-source.mjs`; it does not infer planar geometry from local normals.
On certified finite paths S=(1-a)B+aR, the two nonnegative contributions are
retained separately. B includes direct glints/emission; it is not diffuse-only.
Unavailable/no-reflection/unsupported paths are distinct statuses. Unsupported
paths retain canonical color rather than inventing a virtual source depth.

`shaders/webgpu/glossy-optical-eligibility.mjs` reads the actual canonical
1120B Glossy records and exports16B/pixel application/count metadata. Equal
F16 RGB is NOT proof that Glossy was unapplied. The image adapter explicitly
rejects applied/unknown Glossy for the planar split. Authored capture has1506
such pixels. No second scene storage buffer is added to either capture stage;
each stage stays within eight storage buffers. No shading or record is mutated.

## Filtering And Visibility

`shaders/webgpu/dof-additive-composite.mjs` reuses canonical CoC/bounds/alpha
and the existing source-area fine/coarse gathers. A radiance-only layer uses
`sharpRGB*(1-sourceCoverage)+nearIntegratedRGB+farIntegratedRGB`; it must not
divide RGB by receiver coverage or be treated as another opaque surface.
The original metadata alpha remains untouched. Original opaque composition
continues separately for the weighted base. These are fixed-input linear
radiance operations, not a new opacity or hidden-geometry certificate.

The first full-color layer image has light over foreground boots: additive
transport alone does not supply visibility. The successor uses the existing
geometry-demand/transition policy, with actual character BVH root,31 authored
sphere slots and both finite line-light bounds. It traces and shades64 actual
lens samples only in the selected tiles, independently of the dense reference.
Selected RGB means match the dense64-sample means exactly; absent counts remain
zero. The transition's unit core and coarse guard are unchanged. No screenshot-
specific ROI, lamp blur gain or aperture reduction is introduced.

Central unsupported records outside this demand are zero in both captured
views. That is NOT aperture-wide completeness, reflected-secondary visibility
or whole-world proof. Finite mirror edges and view-dependent secondary radiance
still require qualification. Shadows/reflections elsewhere are not covered just
by projecting primary character/sphere bounds.

## Real GPU Execution

`tools/planar-dof-lab-gpu.mjs` uses the real posed Lab host, full indexed FBX
BVH, textures,31 spheres,8 boxes and2 line lamps. It produces center sharp HDR,
compact sources, real Glossy metadata, base/additive reconstruction, a fresh
dense64-path reference and an independent sparse64-path reconstruction. The
reference is computed from all actual RGB readbacks, not cached final HDR.
Raw samples0/31/63 are retained; the other61 raw samples are NOT archived.
Do not claim the stored mean can be independently rebuilt from just those three.

512x320, aperture0.3m, focus4m, authored frame16/downward20-degree frame64,
NVIDIA RTX3060Ti/Ampere, Dawn D3D12 driver32.0.16.2114. Baseline below is the
prior single-layer coherent reconstruction, NOT the shipping sparse three-tap
operator. Metrics use the complete linear-HDR image, not a cherry-picked crop:

| View | Single-Layer RMSE | Layer-Only RMSE | Physical-Geometry Hybrid RMSE | Physical Pixels |
| --- | ---: | ---: | ---: | ---: |
| Authored | 10.210269 | 10.210269 | 0.003351 | 97088/163840 |
| Downward | 1.656557 | 0.541049 | 0.299214 | 48000/163840 |

Downward layer-only now has the broad connected reflected lamp rather than the
narrow single-depth strip. Physical geometry restores foreground boot visibility;
the sampled/non-sampled noise difference remains visible. Authored bright primary
lamp radiance is corrected by the actual physical-light support, not by the new
planar depth helper. This is not a universal improvement attribution.

All captures have empty GPU errors and zero retained host/transport/DOF resources
after disposal. Jobs finish around17s including compilation,CPU readback/analysis,
dense reference and sparse verification. That elapsed time is NOT GPU pass time,
game FPS, portable cold compilation or a performance acceptance gate.

## Evidence And Reproduction

```text
node tools/planar-dof-lab-gpu.mjs ABS_DAWN NEW_ABS_OUTPUT authored
node tools/planar-dof-lab-gpu.mjs ABS_DAWN NEW_ABS_OUTPUT downward
```

Run serialized under the existing6GiB/120s/4GiB-free/256MiB-artifact guard.
`tools/pack-planar-dof-evidence.mjs` authenticates raw AND stored input hashes,
then repacks gzip9 and shares unchanged authenticated prior artifacts. The
archive `docs/evidence/planar-layer-images-qualified-20261108/{authored,downward}`
retains all146 logical artifacts in79 new blobs (31500452B) with26 prior references.
It includes the exact17 transport modules captured by the owner's `saveSource`
hook and all six frozen DOF factory outputs actually supplied to preparation.
The earlier untracked archive lacks that complete executed-module provenance
and is not the qualified root. Qualification here means data/source integrity,
not image quality or runtime admission.
Raw capture identities remain; original report gzip-storage pins describe
capture provenance, not the repacked storage files. No historical receipt was
rewritten. The PNGs are actual GPU images using canonical display transfer,
without another optics pass; they are not generated concept art.

No runtime registration, native export, production deployment or full-frame
speed claim is made. The next step is visibility-aware low-sample reconstruction
and measured whole-frame admission, not enabling64 samples in ordinary play.

The complete Node run passes5257, skips38 and fails0; eight independent image
receipt tests are included. Existing pass assembly still passes. The new shared
modules execute on D3D12 in the captures, but are not in the ordinary web/native
banks, so no new web build/native execution is claimed. The prior trusted HTTPS
build remains unchanged. Sources, actual methods, invariants and open limits are
linked from the feature map and temporal-camera skill.
