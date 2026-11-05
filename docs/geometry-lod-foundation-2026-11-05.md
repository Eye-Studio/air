# Geometry LOD With Positional Error Bounds

## Implemented Scope

Two host-independent data modules implement a missing part of the requested
distance simplification architecture. They are NOT installed in the active
renderer, native host, physics or default scene. They do not fix current Earth
FPS. Integration must preserve the ownership and quality boundaries below.

`engine/render/geometry-lod.mjs` owns generic graphics selection, with no world,
network, physics, asset or GPU dependency. `createGeometryLodPolicy(levels)`
copies ordered complete-mesh descriptors: id, producer-certified symmetric
Euclidean position error in metres relative to level0, and triangle count.
Level0 is the zero-error reference. Arbitrary sampled triangles are not an LOD.

Selection uses final output pixel height, NOT internal 2x2 rendering resolution.
All supplied perspective views must satisfy the same error budget, including
both eyes for stereo. Off-axis and depth displacement matter, not only distance.
Near-plane uncertainty retains reference geometry. Coarsening uses conservative
hysteresis; exceeding the budget refines immediately. Invalid/unsupported input
rejects rather than silently dropping geometry. There is no frustum/horizon
culling, collision substitution or permission to omit shadow/reflection casters.

For an error-inflated bounding sphere entirely beyond the near plane, the
perspective Jacobian spectral norm is `focal/z * hypot(1,rho/z)`. Conservative
minimum depth and maximum transverse radius bound that norm over the whole
position-displacement segment. Multiplying by certified displacement bounds
projected movement; floating arithmetic receives outward padding. World doubles
are subtracted before projection, never independently converted to f32.
This is a positional planning bound, not a normal/texture/occlusion certificate.
Sparse level/view arrays reject explicitly; positive projection underflow or
subnormal intermediates retain detail rather than creating false zero errors.

## Concrete Terrain Producer

`engine/terrain/regular-grid-lod.mjs` owns copies of dyadic square F32 height
grids, 1..512cells, spacing >=1micrometre, span <=8192m, finite heights within
1e7m. It emits complete regular-grid level descriptors and copied coarse height
arrays; no vertex or triangle holes. Topology is the existing `[a,c,b]/[b,c,d]`.

Coarse edges/anti-diagonals follow chains of fine edges/anti-diagonals. Each fine
triangle therefore lies inside a coarse triangle. The height difference is
affine there, so its maximum absolute value occurs at a fine vertex. Both meshes
cover the same XZ square: vertical correspondence bounds both directed Hausdorff
distances. Computed vertex error receives a 64eps(M+1) arithmetic guard: <=8
rounded operations, dyadic weights exact, intermediate magnitudes <=5M. A
cumulative maximum makes level certificates monotone even when raw errors fall.

Producer bounds enclose the full source mesh. All input/returned height arrays
are isolated copies; metadata is frozen. Preparation is asset/residency work,
not a per-frame operation. No native implementation was duplicated; native
consumption/packaging of these descriptors is still an integration requirement.

## Actual Captured Grid

Retained original frame217 binding16: enabledv1,256cells,4mspacing,1024mspan.
Raw height SHA `6bb9185bc2d7adc8d80ffca412fb11d67104ffc1c9769bcdaa63b673d72297bd`.
Its264196bytes are retained gzip241594bytes; no433MBcapture needed for tests.
Gzip SHA `9cbe2ce0ca2289782d0c86e28acd834c480d7aebd9136ce799b9716f73362ab6`.
JSON retains original capture/packet identity, source hashes and all levels.

| Stride | Complete triangles | Certified position error, m |
| --- | ---: | ---: |
| 1 | 131072 | 0 |
| 2 | 32768 | 0.117652 |
| 4 | 8192 | 0.235144 |
| 8 | 2048 | 0.431303 |
| 16 | 512 | 0.668894 |
| 256 | 2 | 1.097555 |

This is geometry complexity/error evidence, NOT rendered triangle throughput or
an approved level for the current view. Final source recook15.185ms is one host
CPU observation, not a benchmark, per-frame overhead or GPU/FPS saving.

## Authority Audit And Integration Gates

Independent review confirmed local triangles ALREADY serve primary/secondary
queries. App samples the composed radial relief into a tangent grid (4m with
point detail, otherwise16m); CPU/Jolt use its triangles. Global point terrain
uses angular bilinear interpolation plus blends. Same source does NOT mean
identical continuous surfaces. Shader masks global roots inside valid local
patch footprints after global tracing, then selects local triangles.

This work does not repeat the closed one-triangle BVH/DDA replacement. Nor may
its planar-grid certificate replace radial-field authority or justify changing
existing masking, roots, seams or Jolt support. Before renderer rollout:

1. Bind the certificate to the actual owned mesh generation and transforms.
2. Maintain complete cross-patch topology with stitching or compatible levels.
3. Preserve full collision authority independently of visual simplification.
4. Validate actual packed GPU geometry, normals/materials, moving silhouettes,
   nearest-hit ownership, reflections/shadows and both-eye results.
5. Measure whole-scene foreground cost/startup before default or publication.

## Verification

Focused tests cover projection/displacement samples, off-axis/depth/stereo,
final output size, near plane, hysteresis,150billion-metre common translation,
ownership, regular-grid continuous error, ridges, cancellation, diagonal and
outer boundaries, max512grid and unsupported inputs. A retained real-grid test
reconstructs every certificate and the decreasing raw-error case. The initial
review found subnormal-spacing radius underbounds; minimum supported spacing
and adversarial corner tests now reject that case.

Independent reviewer also found sparse arrays and positive projection underflow;
both now retain safe validation/detail. The final-bound underflow test uses a
normal ratio with a small focal factor, separately from the ratio guard.
Final full Node suite3548PASS55skip0fail/58.574s; handle90974 terminal. Reviewer
closed after source review, without independent runtime/tests. No application
build, shader compilation or GPU image/frame-time acceptance was performed.

Run `node --test tests/geometry-lod.test.mjs tests/regular-grid-lod.test.mjs`.
No browser action was attempted after the previous Windows URL-policy stop;
no extra app/server/window, shader compiler or security changes. Owned Node
test processes finished; no long-running helper was started.
