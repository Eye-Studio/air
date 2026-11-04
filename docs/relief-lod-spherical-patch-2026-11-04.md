# Relief Patch Directional Support

Status: isolated codex/relief-lod-pyramid-20261104 candidate, no renderer import
or GPU/native/default/FPS acceptance. Fixes the concrete loose-volume problem
observed in docs/relief-lod-projection-2026-11-04.md, not an unchanged root trial.

## Method And Ownership

engine/terrain/relief-lod-projection.mjs adds explicit
`boundsMethod: 'spherical-patch'` to projectReliefLodError. Default remains the
previous 'aabb', preserving its tests/callers. The new path does NOT transform
the large body-axis box. It finds directional support of the spherical
latitude/longitude/radial domain along each camera basis axis:

```text
dot(n,unitSphere) = cos(lat)*(nx*sin(lon)+nz*cos(lon))+ny*sin(lat)
```

Longitude extrema are endpoints or atan2(nx,nz)+k*pi. Since cos(lat)>=0 on
the supported latitude range, longitude minimum/maximum separate; each latitude
support is again a linear sine/cosine extremum. Multiply by the positive radial
interval with both signs, then subtract the camera projection. Interior extrema,
poles, full longitude and inner versus outer radius are included. Directional
intervals feed the existing displacement/near-plane/basis-norm bound. No AABB
eight-corner transform executes in this path. Engineering256EPS scale padding,
including camera/radius magnitude, is NOT formal interval/libm proof.

sphericalReliefBounds stores an immutable domain snapshot in private WeakMap.
Changing the caller's geography cannot stale it. A spread/JSON/structured clone
does not acquire authority: patch mode returns unbounded/patch-unavailable;
the old AABB mode still accepts valid cloned boxes. This ownership rule is not
an authenticated serialized source contract; that remains open. Unsupported
methods throw; frame/source/projection mismatch and numeric/near uncertainty
still fail closed. runtimeAdmitted remains false. Symmetric perspective only.

## Actual Evidence

```text
node --test tests/relief-lod-pyramid.test.mjs tests/relief-lod-projection.test.mjs tests/relief-lod-projection-edge.test.mjs tests/relief-lod-patch.test.mjs
node tools/relief-lod-view-fixture.mjs --out=<new absolute JSON file>
```

Coordinator35/35PASS1038.2ms; JSsyntax/diffcheckPASS. Hilbert independently owned
eight new patch tests: dense direct 3D two-point perspective displacement,
wide/polar/dateline/full-sphere geometry, arbitrary interior support, low45deg
altitude, actual near rejection, nearly orthonormal basis, centimetre clearance,
inner-radius support and ownership/method/identity guards.8/8passed independently;
no correctness finding within reviewed Earth-scale cases. No GPU/runtime claim.

Actual pinned source report uses explicit v2 comparison, retaining old v1:
docs/evidence/relief-lod-spherical-patch-alps-20261104.json. Same source SHA
e5415aca57a2fc04fe8e1a67d8b7d34f709317020bdec2f10d5067eeed008419; same18views,
same1920x1080/55deg/1px budget. Patch mode gives bounded proposals17/18 versus
AABB12/18. Five of six100/1000m false refusals disappear. The remaining100m
case43.798N/11.7028E correctly rejects: local source height range520.409..692.811m
and computed minimum depth-23.973m indicate real elevated terrain in front of
the near plane. It must remain canonical, not delete that terrain. At200km
42.1953N/6.995E moves L5->L6; at2000km the other regions L6->L7 and L7->L8.
These are proposal differences, NOT rendered pixel comparisons or FPS savings.

## Remaining Gates

Do not repeat the now-passed low-altitude AABB diagnosis. Next bind actual
source-owned serialized fields/envelopes to sampler ABI and full visible cover;
the current report still samples only one containing cell per level. Raw fine
model is NOT parent/fine blend, normals/BRDF, f32, seam/morph, nearest-root or
object-competition admission. Reflections/Solar need independent footprints
and visibility envelopes. Actor/Jolt stays canonical. Real shader integration,
image/fallback/HDR/motion cost and native parity are not yet established.
