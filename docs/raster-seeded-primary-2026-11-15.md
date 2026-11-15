# Covered-pixel object stage for raster-first primary

Status: shared WGSL primitive, opt-in/OFF. No RHI scheduling, texture admission,
canonical fallback dispatch or full-frame acceleration is implemented here.

`shaders/webgpu/raster-seeded-primary.mjs` appends a covered-pixel primary
function to canonical dry/nonorbital scene source. The original source and all
secondary query functions remain byte-identical. Its cloned object loop retains
canonical sphere, box, finite-light and character queries, but removes the
planet body query entirely. Stage selection demonstrably prunes all planetary
intersections and `traceScene` from the executed object-stage module. This avoids
building a giant new stage that contains both seeded objects and scalar-planet
fallback: fallback must be a separately scheduled, disjoint canonical pass.

## Admission and ordering

The caller must explicitly admit a terrain seed for the exact source/view,
pinhole ray and covered pixel. Basic WGSL validation checks finite positive
metric depth, unit normal, finite nonnegative colour, bounded material values,
finite UVs, nonemissive planet-only flags and non-sphere identity. It does not
prove geographic/LOD accuracy, validate host generation tokens or decode MRTs.

`traceCoveredPrimaryWithTerrainSeed` returns `{hit,resolved}`. An absent,
unadmitted or malformed seed returns `resolved:false`, **not** a completed
clear/sky result. A host must leave such pixels to canonical fallback. Valid
seeds are compared after the unchanged object loops; foreground objects win,
background objects lose, and objects retain canonical equal-depth precedence.
No seed may authorize deleting global secondary/shadow/path queries.

An independent Codex review found the initial `hit=seed` ordering reversed
equal-depth precedence. Fixed by tracing objects first and applying terrain
only if strictly nearer. Local source/Naga tests and actual GPU sphere/box tie
cases verify the fix; no second independent review is claimed. Reviewer closed.

## Actual GPU evidence

Owned child13940 completed exit0 after739.59ms, without deadline/kill/GPU error,
RTX3060Ti/Dawn D3D12 driver32.0.16.2114. This is whole-test process time, not
shader-only compilation time, frame timing or a guarantee on another device.
The actual canonical object-query stage uses synthetic sphere/box buffers:

- Four ordinary cases: foreground sphere, farther sphere behind terrain,
  foreground box, terrain without an object.
- Two exact-depth tie cases preserve sphere/box ownership over the terrain.
- Ten invalid/unadmitted cases return unresolved, including NaN/Infinity depth,
  zero normal, negative colour, emission, character/water flags, NaN UV and
  inappropriate sphere identity. Three output-tail canaries remain unchanged.

Character query code remains in the selected module, but character visibility
is OFF and textures/BVH bindings are dummy resources. This is not a live
astronaut, animation, material, lighting or image regression test. Water and
orbital scene topology reject at factory admission rather than silently losing
their intersections. The first GPU preflight rejected constant NaN construction
in the QA entry; invalid values now come from runtime bitcasts, without changing
the actual seed-validation logic.

Archive `docs/evidence/seeded-primary-20261115.zip`, SHA256
`288394169958d12bc5abb3b11300a078452b254e9bf89f6a239e2d184af296ec`, retains
owner/logs, actual source, primitive/frame bytes, binding metadata, diagnostics,
raw results and report.18focused source/default-preservation, raw GPU replay,
tie/invalid/canary negative, dense-history and public-doc tests pass, including
actual WGSL compilation by native Naga. Native application export/activation
and parity are not implied by portable WGSL validation.

```text
node tools/seeded-primary-gpu.mjs <dawn-index.js> <new-output-directory>
node --test tests/raster-seeded-primary.test.mjs tests/seeded-primary-evidence.test.mjs
```

Next: explicit immutable seed-target/view/source resource contract and two
disjoint dispatch masks, stale/absent seed fallback, then live character/object
occlusion, final-scene images and inclusive full-frame cost. Simply calling the
covered function for every pixel would create holes. Current render passes,
root dist,4173server and production remain unchanged.
