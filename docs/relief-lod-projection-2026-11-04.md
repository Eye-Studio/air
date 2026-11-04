# Relief Cell Height And Perspective Bounds

Candidate only on codex/relief-lod-pyramid-20261104. No runtime import, public
default, native integration or measured FPS improvement. Original full goal
remains active. This extends the actual field producer, not another unchanged
exact-root traversal/sky experiment.

## Representation

engine/terrain/relief-lod-pyramid.mjs now publishes immutable defensive
cellHeightBoundsM Float64 snapshots, interleaved[min,max] for every CLOSED
coarse cell. Bounds contain BOTH the original and stored rounded coarse fields
over the same complete knot overlay used by residuals. L0 is included. The
heightBoundsPaddingM engineering F64 guard is separate from L0's zero geometric
error. Unsampled source peaks cannot disappear from the patch volume. Source,
returned snapshots and metadata mutation cannot stale authoritative samples.
These additional envelopes are not yet in the old v1 binary fixture format.

engine/terrain/relief-lod-projection.mjs is platform-neutral, IO/GPU-free F64
math. sphericalReliefBounds encloses a latitude/longitude/radial-height patch
with Air sphere axes: North+Y, Greenwich+Z, East+X. Endpoint and cardinal trig
extrema handle poles, antimeridian and full longitude spans. Independent dense
world.js tests compare actual coordinates, including degenerate patches.
Engineering libm/outward padding is NOT a formal interval proof.

projectReliefLodError transforms all eight AABB corners into the camera frame,
not just the region centre. Camera and bounds must share a named body-fixed
metre frame; no absolute astronomical-coordinate subtraction. The near-
orthonormal basis norm is bounded by sqrt(max absolute Gram-row sum). Error e
includes caller-supplied extraErrorM, scaled by that norm. With conservative
minimum depth z, absolute lateral extents x/y and vertical-FOV focal pixels f:

```text
screen error <= (e / (z-e)) * f * sqrt(1+(x/z)^2+(y/z)^2)
```

This bounds a 3D displacement's 2D Euclidean projection. The denominator uses
the displaced point, not just original depth. z<=near+e returns unbounded;
overflow/underflow uncertainty fails closed. Divide before focal scaling to
avoid erasing recoverable subnormal displacement. Explicit incompatible
projectionModel returns unbounded; supported symmetric perspective is not
orthographic, fisheye or XR asymmetric/lens-shift projection. Width validates
the viewport but square-pixel focal scale derives from height/vertical FOV.

Frame/sourceKey/64hex-generation mismatches fail closed. Matching labels are
NOT proof that caller bytes came from that generation: authenticated serialized
data/ABI binding is still required. Result runtimeAdmitted is ALWAYS false.

## Evidence

```text
node --test tests/relief-lod-pyramid.test.mjs tests/relief-lod-projection.test.mjs tests/relief-lod-projection-edge.test.mjs
node tools/relief-lod-view-fixture.mjs --out=<new absolute JSON file>
```

Coordinator27tests PASS,988.1ms; source syntax/diff checks PASS. Prior independent
worker supplied dense closed-cell/geographic/projected-displacement tests.
Singer separately added seven edge tests and found TWO real regressions:
subnormal intermediate underflow and ignored explicit projection layout. Both
fixed, coordinator27/27 and independent7/7 rerun passed. No GPU compile/build
or ordinary scene/image/FPS evidence follows from these CPU checks.

Actual immutable reviewed report:
docs/evidence/relief-lod-view-proposals-alps-reviewed-20261104.json.
The tool reuses exported loadReliefLodSource from the existing fixture: pinned
manifest/four tile integrity, production decodeGlobalRelief/createFineRelief
and halo checks, actual602x602 fine packet. No source asset/cache mutation.
Raw height SHA e5415aca57a2fc04fe8e1a67d8b7d34f709317020bdec2f10d5067eeed008419
matches the previous field. Geographic lattice is gx=east*60+.5 and
gy=south*60+.5, not an invented ten-degree endpoint mapping.

18nadir proposals: three locations,100m..20000km altitude,1920x1080/55deg/1px.
At200km the mountainous46.0017N/8.9983E retains L0;43.798N/11.7028E proposesL1
at0.56246px;42.1953N/6.995E proposesL5 at0.42377px. At2000km they proposeL6/L7/L6,
and20000km L10. Near100/1000m this axis-aligned volume is too conservative and
falls back canonical; it must NOT be interpreted as needing detail deletion.
This exposes the next practical bound-quality issue, not a performance gain.

## Remaining Admission Gates

The report samples one containing cell at each level, NOT a complete visible
surface cover/selector. It models RAW fine heights, not parent/fine smoothstep
blending, ellipsoid, normals/BRDF or source CRS conversion. Body AABB is loose
for shallow views; tighten conservative patch support before runtime utility
claims. Need owned source-bound serialization, shared WGSL-f32 error budget,
complete cover/seam/morph, projected normal filtering and nearest-root/object
competition fallback. Secondary reflections and Solar visibility need their
own footprints/envelopes, not reuse of this primary-camera bound. Actor/Jolt
contacts remain canonical. Then integrate behind a switch and measure matched
whole-Earth GPU cost/startup/fallback/HDR/motion/native parity before deployment.
