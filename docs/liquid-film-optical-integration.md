# Film Optical Integration Contract

Source inspection by Codex Franklin, 2026-10-05. Not rendered acceptance.

## Current Ordinary Chain

`engine/game/glass-liquid-scene.mjs:createGlassLiquidScene` authors particles,
volume, surface specification and solver-local floorY.
`env/browser/glass-liquid.mjs:resolveGlassLiquidHostMode` selects model3 through
glassSurface=sparse; `glassLiquidComputeFilenames` does not load film.
`rhi/glass-liquid-runtime.mjs:createGlassLiquidRuntime` constructs
`createLiquidSparseSurfaceGpu`; step reconstructs simulation positions/count/pose.
`rhi/liquid-sparse-surface-gpu.mjs:reconstruct` orders topology and geometric
field, optionally isolation/caps/joint publication. renderData.field/status go
to `rhi/glass-liquid-view.mjs:createGlassLiquidView`.

`shaders/webgpu/glass-liquid-view.js:createGlassLiquidViewWGSL` assembles shared
dense and sparse readers. glvNearestScene calls sparseLiquidFieldIntersectAfter;
glvMediaForHit/glvDielectricForHit/glvTrace implement signed media, Beer,
Fresnel, refraction and total internal reflection. ray-liquid.js LiquidFieldHit
is[t,normal,valid,exhausted,entering]. ray-liquid-sparse.js:sparseReadHeader
requires model3 and cubic(cells+1)^3 tiles; model4 cannot replace this field.

## Required Addition

Separate model4 reader is now local and isolated-GPU checked; read
`docs/liquid-film-ray.md` for API, seam ownership, evidence and open limits.
This does not change the ordinary chain described above.

Retain model3 bulk. GPU route/materialize supply disjoint compact bulk and film
groups; use GPU counts, never production particle readbacks. Reconstruct bulk
and model4 planar film separately. Model4 has header32words, pose/clock16-27,
floorY word8, directory[tx,0,tz,nodeStart], nodes[H,dHdx,dHdz,0] and(cells+1)^2.
H is metres; slopes are dimensionless. See liquid-sparse-film-field.md.

Add a planar reader/intersector with the existing hit contract. Extend both
glvClassify/glvOutsideDensityMedium and nearest-boundary selection to the
bulk/film union. Suppress internal water/water boundaries. Distinguish owner
of known-origin continuation; a single bulk-known flag cannot encode both.

The view currently uses one uniform and two storage buffers, three with caps.
Film field/status would make four/five storage, under the default limit.
Film compute already has eight storage plus uniform: keep joint publication
separate rather than adding resources to its bind group.

## Publication, Geometry And Evidence

Joint acceptance must include both statuses, identical pose/clock/revision,
disjoint assigned volume, empty groups and whole-pair rollback. Existing
liquid-joint-publication.wgsl:jointValid validates model3/components, not film.
Current exact CSR coverage checks membership, not revision identity. Caller
must keep input buffers immutable until submission/fence acceptance.

Define interpolation before normals. If H is bilinear, derive its gradients
from that same bilinear H; do not interpolate unrelated analytic slopes for
geometric normals. `engine/water/liquid-film-field-metrics.mjs:measureSparseFilmGraph`
integrates the unclipped bilinear graph cell-by-cell and checks bitwise shared
nodes. This is a diagnostic, not clipped optical-volume acceptance. Quantify
visible mass after glass/floor clipping; masking alone does not conserve volume.

Native ordinary Glass is absent in native/src/scene/mod.rs. The native
liquid-ray-probe only exercises dense helpers. Native model4/optical images,
real long483Jolt pour and simulation/render cadence remain required.
