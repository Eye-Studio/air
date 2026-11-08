# Rejected: Full-HDR Reprojection For Aperture Rays

## Decision

Do not register or activate this candidate. Its live shader/tool were removed;
only authenticated offline sources, images and rejection tests are retained.
The normal application, native scheduler and production defaults are unchanged.
The previous goal turn made progress by establishing actual correlated primary
visibility. This turn tests a colored reconstruction and rejects it on measured
quality and cost, rather than treating valid pipelines as a finished DOF fix.
The full original goal and the supplied sphere-copy screenshot remain open.

## Candidate And Controls

Actual physical lens primary rays select the frontmost surface. A small shader
reprojects that world point into current sharp HDR caches (main plus genuine
character-excluded background). All four bilinear taps require matching material
flags/sphere ID, compatible normals, roughness, albedo and geometry. Cache
acceptance is deliberately approximate: geometric agreement cannot establish
view-independent radiance. RGB is reused but alpha is recomputed from actual
sampled depth, never copied from cache.

An 8x8 OR mask marks any rejected pixel. Those complete tiles run all canonical
Direct/Specular/Glossy stages. The existing immutable-demand contract is not
weakened: the candidate explicitly retraces primary visibility in fallback tiles
instead of mutating a primary ticket's demand texture. This extra cost is included.
Reference rendering uses the existing primary-hoisted full-shading ticket route.
Poisoning both cache depths forces full fallback and gives exact reference bytes.

Initial isotropic world-point proximity wrongly rejected grazing planar floor
samples. A local tangent-plane check admits valid projected floor footprints,
while rejecting offset planes, near-parallel rays and behind-camera intersections.
The stronger admission then exposes the more important full-radiance problem.

## Actual GPU Outcome

RTX3060Ti/D3D12,512x320,64 lens samples per frozen snapshot, aperture.3m/focus4m.
Authored frame16 and frame64 with explicit20-degree downward witness camera.
This is not an ordinary game frame or consecutive animation acceptance.

| Snapshot | Cached 8x8 Tiles Of 2560 | Per-Sample RMSE Maximum | HDR Component Error Maximum | Candidate Median ms | Reference Median ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Downward64 | 178..505 | 2.551760 | 56.251587 | 6.356992 | 5.767168 |
| Authored16 | 504..942 | 0.012292 | 5.030762 | 8.028160 | 7.274496 |

Medians exclude first8 of64, average the two middle values of56. Candidate and
reference are interleaved, not controlled A/B/A; no stable speedup/FPS claim.
Intervals include visibility, reuse/mask and fallback/full transport respectively;
not image readback, compilation, base cache production or final presentation.
The candidate is slower in both snapshots even before charging cache generation.

All fallback-tile pixels and metadata alpha agree exactly with the reference in
all64 live comparisons. The forced-fallback control is full-view exact. No GPU
validation/device errors; all owned resources retire. These execution controls
do not rescue either failed quality or failed cost.

The64-sample mean display images look similar after tone mapping, but that hides
large linear-HDR errors in bright reflections. Do not use a display screenshot
alone to qualify radiance reuse or assume geometry guards validate rough/glossy
view-dependent lighting and camera-dependent material filtering.
The error split between view dependence, material footprints, interpolation and
stochastic shading has not been isolated; no single cause is claimed proven.

## Retained Evidence

`docs/evidence/dof-radiance-reuse-rejected-20261108/{downward,authored}` contains
raw/stored SHA256 indices, exact executed WGSL and source snapshots, both64-sample
means/PNGs, timing words, per-sample reports, forced-fallback output and raw
candidate/reference/mask captures at sample0/31/63. All64 means/errors were
computed live; only those three raw sample pairs are retained, so the complete
mean/error series cannot be independently reconstructed from this compact archive.

Run `node --test tests/rejected-aperture-radiance-reuse*.test.mjs`.
Historical factory replay uses authenticated archived source, not a shipping
shader or new hidden fallback path. The original pipeline attempt first failed
WGSL compilation on a reserved identifier, then the corrected runs executed.
All18 focused rejection/replay tests pass; active shader assembly also passes.
Full Node suite:5177 passed,38 skipped,zero failures (106.3 seconds).
No driver/security changes, open GPU jobs, public activation or deployment.

## Next Route

Do not tune the reuse thresholds until these snapshots pass or hide HDR spikes
with clamping. Keep real radiance evaluation for sampled rays in occlusion
regions. Combine a fast coherent postprocess elsewhere with sparse physically
shaded near-silhouette regions, conditional near/far color reconstruction and
temporal/spatial denoising. Existing sparse demand and accumulation should be
reused, not cloned. Ray demand must be distinct from broad history-reactivity
support; copying every shadow/reflection reactive tile into ray demand defeats
the intended cost reduction. Preserve masks through projected CoC/support halos.

This direction follows the selective ray/postprocess separation in
[Hybrid DoF (2020)](https://arxiv.org/abs/2210.04981). It is a research reference,
not evidence that Air has implemented or qualified that entire method. Ordinary
colored motion, sphere overlap, all methods, native/XR and frame budget remain
required before promoting the replacement to production.
