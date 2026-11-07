# Full Character Optical Primary

## Why

The ordinary renderer uses a full-detail late raster astronaut. Its legacy
ray path linearly scans an incomplete triangle subset, which is neither a
topology-safe LOD nor an acceptable replacement for the raster silhouette.
Enabling that path for optical sampling would risk both holes and excessive
work. The existing full shadow BVH already contains real posed positions AND
UVs in the shared sixteen-float triangle packet. Reuse that representation.

This milestone is optional and not activated in the ordinary game. It advances
character ownership for the physical optical route; it does NOT fix final
bokeh, publish a new default or prove a frame-rate gain.

## Shared Implementation

`shaders/webgpu/character-bvh-visibility.mjs` exports
`withCharacterBvhVisibility(h)`. It scopes just the character shader factory,
leaving the ordinary bank, original shadow/line queries, triangles and normal
map helpers unchanged. Source-drift checks reject unqualified canonical changes.

The new nearest query derives the existing stackless traversal/slab algorithm,
retaining barycentrics and original triangle ID. Position/UV loads use the full
packet's triangle base. Material, roughness, visor weight and normal-map code
are extracted verbatim from canonical traceCharacter; they are not reauthored.
Material evaluation happens after finding the nearest surface, not on every
intermediate hit. Missing/invalid full metadata returns no primary hit; there
is no capsule/proxy/subset fallback. Buffer/node/escape/triangle bounds and
integer metadata are checked before dependent accesses.

Exact coplanar ties prefer the lowest ORIGINAL triangle ID, independently of
BVH order. Independent review identified that strict-distance-only traversal
otherwise chose a different UV seam from the original indexed scan. A GPU
control deliberately visits two coincident triangles in reversed order with
different UVs; all167hits retain triangle0's UVs after the repair.

The adapter composes with `withApertureLensState` and the existing sampled
primary. The same actual lens ray traces the complete posed astronaut; no
late pinhole raster overwrites its Gbuffers in the controlled optical fixture.
No runtime producer-demand/readiness/late-raster policy is changed yet.

## Actual Evidence

`tools/helpers/character-visibility-reference.mjs` uses the actual FBXLoader,
shared model preparation and CPU skinning, then the shared full shadow packet.
Source FBX SHA256 is6263cbce830f9290bc7c813743125afe82d08197173588f746865ae462292916.
Two actual idle poses at0/.4s have different packet bytes:65691vertices,
94800triangles,189599nodes. Normal/color/roughness PNGs and flipY use the
existing material mapping. Existing FBX warnings about discarded excess skin
weights and unsupported SpecularFactor remain; this does not certify them.

Actual local D3D12 results from `tools/character-bvh-visibility-gpu.mjs`:

- 256 independent supplied rays per pose:73hits/183misses. An F64 brute oracle
  scans the ORIGINAL indexed full mesh, not BVH ordering/bounds. Maximum depth
  difference1.038e-6m; maximum UV difference1.757e-7. Actual canonical material
  and normal-map evaluation runs for every GPU surface hit.
- Missing packet, invalid range and fractional metadata return misses on all
  rays. Every valid pose also has real hits, so these are nonvacuous controls.
- Actual optical primary96x64:1039character pixels. Independent CPU camera
  origins/directions reproduce the EXACT silhouette; maximum depth difference
  1.431e-6m, material/UV half-float difference0.00048828125.
- Pinhole negative control differs in555silhouette pixels. Subset count0,
  full94800triangles, lateRasterfalse. Hit0 is normal.xyz, distance.W; tests
  require every pixel's distance.W to be written and compare all material fields.
- The optical comparison shares the BVH implementation; independent intersection
  proof is the256brute rays per pose, not all6144optical pixels. Keep scopes
  separate. No final transport, ordinary raster comparison or DOF resolve here.
- All validation/device errors0. Final owned hidden job5.76s INCLUDING import,
  CPU oracle, GPU pipeline creation/dispatch and I/O. This is NOT a GPU timing,
  cold compilation guarantee, frame rate or crowd-performance measurement.
  Existing6GiB/120s/4GiBavailable/256MiBartifact guards remain unchanged.
- Six ordinary/optical primary modules across Lab/dry-world/overview pass Naga;
  native GPU execution was not performed. Shared source, not a duplicate shader.

`docs/evidence/character-optical-primary-20261108/index.json` pins44GPU artifacts,
7native artifacts and18source snapshots. Tests authenticate the current FBX,
snapshots, executed current shader, raw packets/poses/PNG inputs and native
exports. They independently recompute the512brute rays, UVs, tie and optical
camera/primary readback comparisons:

```text
node --test tests/character-bvh-visibility.test.mjs tests/character-optical-evidence.test.mjs
```

All11focused tests pass. `tools/character-optical-preview.mjs` renders raw
albedo/silhouette actual/CPU/pinhole readbacks, not shaded final DOF. Actual and
CPU previews match; a single per-pixel optical sample is visibly noisy. The
small diagnostic crop and stress aperture are NOT image-quality acceptance.
The complete Node suite exits zero (dot reporter). Independent specialist
review found the tie-order compatibility edge above; its repair and167-hit
control are included in the final archived run. All owned GPU/test handles
are terminal; no browser-tool bypass or new visible windows were used.

Two initial fixture issues were rejected, not waived: placeholder line/terrain/
water buffers must meet the actual ABI sizes even when disabled; Hit0 distance
is W, not X. Added creation/dispatch scopes and written-distance assertions,
corrected the fixture, then reran all controls without changing shader/image
tolerances. The later tie fix has its own successful current-source run.

## Remaining Work

Ordinary activation needs explicit full-mesh consumer demand even with shadows
OFF; a shadow-only producer gate cannot retire a packet needed by primary.
Keep immutable per-view pose/origin/frame generation and prevent late raster
overwrites. Validate depth/normal/material parity against the real raster actor,
hidden/visible transitions, animated motion and mono/stereo views. Native/mobile
hosts must use the same packet policy before claiming parity.

Next wire a bounded COMPLETE optical image through existing transport and
reconstruction, with real character ownership. Water/cloud legs and rigid
assets remain open. Whole-image occlusion, filled aperture, noise/history,
motion, frame/memory budgets and the user's broken-bokeh screenshot are still
unaccepted. No new deployment or browser acceptance in this milestone.
