# Optical Transport Path Capture

## Purpose And Boundary

The reported duplicated spheres/shadows remain a failed DOF image. The prior
geometry hybrid also fails reflected-lamp continuity. A combined HDR color and
the first surface depth cannot describe both a floor and its reflected light.
This checkpoint preserves canonical reflection data before reduction/mixing;
it does not replace the shipping DOF, assign optical depths or fix that image.

## Implementation

`shaders/webgpu/optical-transport-aov.mjs` exports a read-only diagnostic from
the existing dry Lab Specular/Glossy continuation compose source. Original
builders, rendering outputs and runtime registration are unchanged. Local
instrumentation captures the actual mix coefficient and Glossy's existing
distance/emission/bilateral-adjusted colors and weights, rather than duplicating
those formulas. Canonical source-seam changes reject assembly.

The source records are 384B Specular / 1120B Glossy. Output is 512B per pixel,
tile-local, at most 128x128 (8MiB), with default sampling step1. Diagnostic
steps2/4/8 are explicit sparse probes, not full-scene coverage. Group0 retains
scene bindings, group1 binding15 is output storage, group2 is read-only records
plus the canonical 16B tile uniform. Logical invocation/output bounds precede
reads; rows are cleared before odd-tile or inactive-record rejection.

The 32 vec4 rows retain primary normal/distance, camera/ray, material roughness,
base/mixed radiance, mix coefficient/fade, reflection origin/direction and six
path lanes. Each path has effective color/weight, secondary normal/distance,
direction/emission and secondary albedo/packed flags. Inactive lanes are zero.
This is not a full Hit export: secondary UV and sphere identity are absent.
Base lighting is not called diffuse-only, nor final-minus-base positive light.
Primary plus secondary travel distance is not universal optical focus depth.

## Reproduction And Evidence

Run the tool in an owned bounded GPU job (6GiB,120s,4GiB-free,256MiB-artifacts):

```text
node tools/optical-transport-aov-gpu.mjs ABSOLUTE_DAWN_MODULE NEW_ABSOLUTE_OUTPUT
node --test tests/optical-transport-aov.test.mjs tests/optical-transport-aov-evidence.test.mjs
```

`docs/evidence/optical-transport-aov-20261108/index.json` authenticates the raw
records, source snapshots, shader outputs and report; identical stored artifacts
share files without discarding their individual names/hash receipts.

Actual Dawn D3D12 execution used NVIDIA GeForce RTX3060Ti, Ampere, driver
32.0.16.2114. Two real posed Lab frames (16/64), authored/downward cameras,
center and physical samples0/31 yield six phases and 2560 probes per role/phase.
The default dense first tile agrees byte-exact with corresponding sparse records.
CPU reconstruction from the actual weights/colors agrees with mixed F32 radiance
within 2e-5+3e-6*abs(expected); rendered half output is checked separately.
Before/after full HDR images are byte-exact. Normal Glossy outputs also agree
with the host sharp image or authenticated prior physical-sample reference.
Live Specular and multi-path Glossy are required across the capture; an
individual view may legitimately have no eligible Glossy materials.

All GPU errors are empty, owned host resources/transport record bytes retire
to zero. The initial capture exposed and fixed an orphan entrypoint attribute
in the new diagnostic factory; tests now require exactly one compute entry.
Factory tests10/10 and independent retained-evidence tests10/10 pass. The full
Node run before the new evidence file was added passed5207, skipped38, failed0;
the new evidence file was run separately afterward. Existing pass assembly
also passes. Browser bundles/native active banks are unchanged, so this
checkpoint does not claim a new web build or native compile/runtime check.

## Still Open

No production activation, ordinary browser console/image/FPS check, native or
XR execution, motion qualification, final optical reconstruction or cost
admission is established. The elapsed diagnostic job time is not GPU pass time
or game FPS. Do not deploy this research branch as a completed bokeh fix.
