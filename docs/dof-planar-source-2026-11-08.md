# Planar Optical Sources And Box Exit Normals

## Implemented Step

`shaders/webgpu/planar-optical-source.mjs` supplies one small shared WGSL
function, not a duplicate web/native renderer. It unfolds a finite reflected
path on a caller-certified fixed oriented plane. The output is a camera-relative
virtual point plus its radial focus distance. It does not assign the receiver
depth to reflected light or infer a plane from an arbitrary local normal.

For unit normal n, plane n.P=h, primary intersection H=C+rd*t1, canonical
normal bias epsilon and reflected direction d=rd-2*n*dot(n,rd):

```text
O = H + epsilon*n
X = O + d*t2
Xvirtual = X - 2*n*(dot(n,X)-h-epsilon/2)
         = C + rd*(t1+t2)
```

The effective mirror is halfway along the canonical normal bias. Mirroring X
about the original plane instead is inconsistent with the actual biased
renderer. This identity is specific to a fixed mirror plane, not a general
optical-depth rule for curved, rough or refractive paths. Do not flip n without
preserving its signed bias. The implementation computes the virtual point
relative to C; it does not add another large world-space position.

Admission requires both explicit plane/mirror certificates, finite normalized
directions/normals, a finite positive secondary hit, matching oriented primary
normal, a primary point on the plane, the expected origin bias and canonical
reflection direction. Caller-supplied absolute tolerances are bounded and are
not silently inflated with planetary coordinates. Rejected output is zero,
with a separate valid field; do not interpret it as a real zero-depth source.
Finite-face clipping and lens visibility remain separate responsibilities.

## Actual GPU Evidence

`tools/planar-optical-source-gpu.mjs` executes the shared function through Dawn
D3D12. `tools/helpers/planar-optical-cases.mjs` certifies actual retained Lab
paths against finite oriented faces of the authenticated authored boxes; unused
zero buffer slots are not objects. It excludes character/body/ring/water flags,
sphere identities, non-applied and secondary-miss paths. The source data comes
from the preceding canonical transport AOV capture, not a synthetic screenshot.

`docs/evidence/planar-optical-source-20261108/` retains inputs, outputs, case
identities, executed WGSL, sources and hashes. There are 10038 real planar
paths,128 independent finite-source/lens controls and12 rejection controls.
RTX3060Ti/Ampere, D3D12 driver32.0.16.2114: maximum virtual-position error versus
independent double-precision point mirroring is7.61e-6m, radial distance error
1.34e-5m. Every valid/rejected classification agrees; GPU errors are empty.
Both 64-lens controls preserve a fixed virtual source while its depth differs
from the receiver depth. Five retained-source/data tests pass.

The first capture failed because the QA face enumerator treated zero-filled
unused box slots as valid axes (NaN comparisons); that enumerator now rejects
nonfinite axes/nonpositive extents. The failed capture is not accepted evidence.

## Independent Intersection Fix

Review also found a real production `intersectBox` defect in
`shaders/webgpu/ray-scene.js`: selecting the exit distance tMax retained the
entry normal, sometimes from an entirely different face. The shader now tracks
the exit face and selects its normal with tMax. Entry results, strict tie order
and the existing .001 distance threshold are unchanged.

`tests/ray-box-exit-normal.test.mjs` executes the extracted canonical body via
CPU vector helpers against independent face geometry: six exits, different-axis
exits, boundary/near-entry cases, ties, unchanged outside entries and300 rotated/
translated randomized cases. This is source execution, not GPU rounding proof.
The dedicated GPU tool verifies the actual extracted kernel separately.

The actual D3D12 kernel executes24 independently checked cases, with poisoned
outputs, zero GPU errors and retained packets/definitions in
`docs/evidence/ray-box-exit-normal-20261108/`. The receipt test reconstructs
the independent face intersections and checks that current default definitions
exactly match the executed kernel. Native `cargo check --offline` validates
active generated WGSL successfully (58 existing warnings); no native image or
whole-frame runtime result follows from that compile.

A subsequent full current Lab transport run also passes all six authored/
downward central/sample0/sample31 controls with HDR byte-identical to the prior
revision. `docs/evidence/optical-transport-box-exit-20261108/` authenticates its
report and current scene/loader, with63 unchanged artifacts referenced from the
preceding archive rather than duplicated. This confirms no change for those
particular real camera/path controls, not all possible scenes or game FPS.

## Historical Evidence Is Versioned

The intentional production fix initially causes58 historical source-parity
failures. Those are not evidence that the old GPU results were corrupted, nor
permission to rewrite old output hashes. Tests now use explicit entry-v0
generation only where reproducing historical modules/hashes. The test-only
`tests/helpers/box-source-revision.mjs` authenticates the complete old/new chunks
and independently pins both function hashes. Restoring the old body must leave
the entire scene chunk exact; duplicate/missing/unknown functions and unrelated
edits reject. Default `loadRayTransport` remains current exit-v1, and current
native-export checks use the current loader rather than the historical one.

Forty affected test files are explicitly labeled historical; their assertions,
raw readback calculations, immutable hashes and frozen candidate admission
guards remain. Source-evolution assertions permit only the exact reviewed
function pair. This is NOT whole-frame GPU requalification: the historical
image/native/performance conclusions remain on the historical revision. New
kernel/GPU and revision-mutation tests separately cover the current box fix.

After migration, the full Node suite passes5233 with38 skipped and0 failed;
the additional retained full-Lab control test passes separately afterward.
Shared pass assembly and native offline check pass. Web build completes in
146.2s and serves `app.3188c2b1bd.js` through the existing trusted HTTPS server
on localhost4173:200,1863739 bytes, SHA-256
`3188c2b1bd039c9a064825e3a7dca46107058d8e0e062e0bba8a9340721438b7`.
Build metadata is4882ddcdf+local changes, not a clean later commit. No new
ordinary browser inspection or public production deployment was performed.

## Not Completed

The virtual-source helper is not registered into ordinary DOF yet. The renderer
still needs separate radiance contributions, source filtering and correct
occlusion/composition; a combined HDR buffer cannot gain this information by
changing its single depth. Curved/rough/glass paths, sky misses, finite aperture
clipping, moving images, ordinary browser/native/XR, frame budget and all three
method policies remain unaccepted. No final bokeh image or deployment is claimed.

The next compositor must preserve actual positive contributions before the
two replacements: for Specular S=(1-a)B+aR and Glossy G=(1-b)S+bQ, retain
`(1-b)*(1-a)*B`, `(1-b)*a*R` and `b*Q` with their respective source metadata.
Do not call B diffuse-only (it contains direct glints/emission), or substitute
the signed G-B residual for reflected radiance. A planar finite Specular path
can use this helper; curved/rough/sky/unsupported paths require their own
representation or actual physical sampling. Correct depth alone does not
establish aperture visibility, radiance constancy or a qualified final image.
