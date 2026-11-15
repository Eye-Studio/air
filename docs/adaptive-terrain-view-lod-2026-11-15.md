# Sampled projected-error terrain LOD

Status: CPU-only candidate, not admitted to ordinary rendering, workers or GPU
publication. This is a different LOD criterion, NOT a newly passing uniform5cm
test. The uniform gate and its retained budget failure remain unchanged.

## Shared method

`engine/world/terrain-projected-error.mjs` snapshots a bounded camera and computes
one scalar error allowance per triangle. Local F64 vertices are transformed
through the tile's immutable anchor/axes into the view basis. With minimum
positive depth z, maximum transverse ratio rho and focal scale F, it uses
`d = pixelBudget*z/(F*(1+rho)+pixelBudget)`. This is the bound obtained from
`F*d*(1+rho)/(z-d)` for a known world-space displacement of length at most d.
The metric matches the engine's **doubled** `mat4ViewProjRayMatch` projection:
F=height/tan(fov/2), not a conventional half-sized focal scale.

The policy uses0.25pixel in screen max norm (per axis), a5cm world-error floor
and1m maximum. Behind/near-plane triangles retain5cm. At close distances the
world floor can exceed the pixel allowance: this is a combined LOD heuristic,
not a universal0.25pixel promise. Scalar field residual is only a sampled proxy
for geometric displacement; no continuous surface/visibility proof follows.

`packed-relief-tile-adaptive.mjs` accepts an optional bounded triangle-error
callback, snapshots triangle data before calling it and caches each limit on
immutable vertex IDs. Original red/green shared-edge propagation remains.
Every finally accepted triangle still passes13training probes (80%reserve)
and3independent holdouts. Caps remain32768triangles/250000calls/8rounds.
Default null policy produces the unchanged uniform result and archive inputs.
The new success status is `sampled-local-target-met`, with per-triangle F64
limits and `errorPolicy:triangle-local`; the old GPU publication owner rejects
it. No setting or implicit capability activation is added.

## Actual retained-view result

The same authenticated packed-v4 packet and actual view that exhausted the
uniform gate now produce:

- 13678triangles /6951vertices;198623total source calls INCLUDING41034holdouts.
- 10610triangles retain exactly5cm allowance; maximum allowance0.38773275m.
- Maximum raw holdout field residual0.22967391m; this is explicitly NOT5cm.
- Maximum normalized holdout residual0.91683056; zero above local allowances.
- Entire same parameter tile remains conforming, with shared internal edges,
  consistent winding and unit parameter area. No region was cropped away.

Receipt `docs/evidence/adaptive-terrain-view-lod-20261115.json` is generated CPU
output, replayed against the pinned original full-RHI archive.26focused metric,
real-view/topology/status, prior uniform GPU-archive and manual tests pass.
Projection tests use the actual engine matrix and known displacement vectors;
they do not turn scalar residual into a proven geometric displacement bound.
No GPU/browser run or timing/FPS measurement occurred in this milestone.

```text
node tools/adaptive-terrain-view-lod.mjs <retained-full-rhi-probe-directory> <new-json-output>
node --test tests/terrain-projected-error.test.mjs tests/adaptive-terrain-view-lod.test.mjs
```

## Remaining acceptance

The metric now carries an immutable exact JSON view key (camera/basis, FOV,
viewport and error settings), preserved in the result. Source generation,
render-origin/source-frame identity and caller-side invalidation still need
separate admission; carrying a key is not enforcement. Before any activation,
enforce that identity, verify actual canonical roots and projected image error, then qualify
GPU raster/query plus full-frame cost. A moved view must invalidate this LOD
before use. Physics and long shadow segments retain canonical geometry/field;
this view-specific mesh cannot become a planet-clear or collision certificate.

Independent Codex source review found no concrete projection/cache/default-path
defect and ran8targeted CPU tests. It identified missing view identity as a
future reuse gate; key added afterward with local regression tests, not a second
independent review. Reviewer closed. No GPU or browser checks by that review.
