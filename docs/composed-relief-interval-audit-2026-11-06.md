# Composed Relief Interval Boundary

## Current Source Audit

Independent Codex Harvey audited actual provider and canonical shader source.
No spatial relief min/max hierarchy certifying the composed GPU field exists
in the examined code. This is a dated audit, not a permanent absence claim.

| Source | Existing summary/identity |
| --- | --- |
| `engine/terrain/global-relief.mjs` | 16-float header; slots4/5 global height extrema,6 Lipschitz bound,7/8 pole values; heights start16 |
| `engine/terrain/fine-relief.mjs` | slot9 fine data offset,10 size602,11/12 window address,13 blend0.5 degrees,14 resolution10800; parent-v2 camera descriptor is seven words |
| `engine/terrain/point-relief.mjs` | d=slot15; d+0..3 parent version/camera pointer/sample offset/parent bound; d+4..35 frame, d+36 support radius; v4 d+37 camera pointer,d+38 moat,d+39 actor-only bound |
| `engine/terrain/point-height-field.mjs` | Frame22/23 source extrema,24/25 neighbor deltas, dimensions7/11, blend15, mapping16..19; not spatial interval levels |

`globalReliefHeightRange` in `global-relief.mjs` is reusable CPU base-field
bilinear-support scanning: longitude wrap, poles, bounded work and global
fallback. Its f64 padding is NOT a GPU composed-field interval certificate.
`globalReliefPointLocalTrace` bounds derivatives, not height intervals.
AIRDEM01/AIRTILE1 asset payloads are flat heights, not interval trees. The
checkout's installed packs were absent in this audit; the retained actual
capture DOES contain the complete active binding18 bytes, so this does not
block a captured-data prototype or justify downloading replacement sources.

## Composition Must Be Preserved

Actual `shaders/webgpu/global-relief.js::globalReliefField` computes:

```text
P = current parent/fine height
H = mix(P, actorPointHeight, actorWeight)
v4: H += (cameraPointHeight - P) * cameraWeight * actorMask
field = radialAltitude(position) - H
```

V4 is additive and is NOT automatically a convex blend of source heights.
A union of raw extrema or extrema of composed corner samples is insufficient.
A tighter convex-union bound requires a separate proof of actor/camera weight
exclusivity across the entire node. Otherwise conservative interval arithmetic
must enclose all terms, including the shared parent term and blend interior.

Point frames are rebased angular mappings, not interchangeable ERP indexes.
`pointHeightCoordinate` uses anchor/axes, projection correction and atan2.
Bounds must cover mapping/rounding uncertainty, interpolation halos, seams,
poles, actor/camera interest/migration and moat ownership. The support contract
must include a radial/query domain when needed for the mapping certificate;
do not assume angular support alone makes a floating-point frame radial-invariant.

Basins are separate replacement patches, not edits to `globalReliefField`.
`ray-intersections.js` independently masks global roots and traverses patch
DDA; patch header8/9 is local Y, not radial altitude. Global-field rejection
must leave those queries and first-root masking semantics intact.

## Proposed Data Contract, Not Implementation

The next useful boundary is an immutable, generation-bound composed interval
sidecar: per-node outward-enclosing `[heightLo,heightHi]`, certified support,
composition/ownership identity, exact source packet/frame generations, body,
radius and reference-frame identity. World/provider code owns it; game scenes
do not invent renderer bounds. Publish it atomically with existing CPU/mesh/
Jolt/GPU field generations and retain exact fallback on unknown coverage.

Reject a ray segment only if its certified radial-altitude interval is disjoint
from the certified COMPOSED-height interval over that entire support. Use exact
active GPU rays from `docs/exact-relief-rays-2026-11-06.md` for the first real
workload study; no CPU reconstruction of ray directions is necessary.

Packet validators require exact lengths/reserved zeros and slot15 is occupied.
Do not append an arbitrary trailer, reuse a stale experimental trailer, or
overwrite a descriptor. Logical sidecar publication does not imply a free GPU
storage binding: check per-stage resource budgets and choose a versioned shared
packing/binding contract across WebGPU/Vulkan/Metal before integration.

No sidecar, tree, GPU traversal, false-negative certificate, speedup, new source
bank or deployment is implemented by this audit. First inspect existing owner
APIs and actual packet provenance, then build/test complete-composition bounds;
do not return to the closed branch/queue/threshold candidates.
