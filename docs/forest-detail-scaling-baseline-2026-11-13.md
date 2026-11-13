# Forest detail scaling baseline

Read-only independent inventory of selected startup-priority-20261112/main65ef.
Not a new feature, GPU measurement or project-wide absence claim.

## Existing traced path

- engine/game/forest-scene.mjs: seeded33x33 placement grid, roughly200m extent,
  30-46m bare trunks, merged static mesh with an80,000triangle budget. Trunk
  collision boxes do not describe the visible trunk geometry.
- env/browser/forest-world.mjs: forest/ground upload, Sun shadows, local fog and
  grass attachment.
- engine/render/static-world-layer.mjs: submits merged mesh handles per view;
  this path has no per-tree projected-error/distance LOD selection.
- engine/render/forest-grass-instances.mjs: deterministic8m tiles, full density
  through12m, rank-prefix thinning toward32m, distance/height/forward rejection.
  Dense preset2304candidates/tile, one new tile/frame, caps96tiles/draws and
  32768instances. Optional visibility callback defaults true.
- shaders/webgpu/forest-grass.mjs: two triangles per tuft, instanced attributes,
  4m height-collapse fade with corresponding previous-frame fade for motion.
- rhi/forest-grass-pass.mjs: cached instance buffers, per-tile instanced indexed
  draws, bounded residency and in-flight ownership.

## Missing in this path

No tree cluster-LOD traversal, far-field tree voxel/impostor replacement or
tree streaming hierarchy was found in these inspected implementations. Current
forest is a bounded authored scene plus grass density LOD, not a demonstration
of city-scale virtual geometry. Do not discard/rebuild existing grass tiling
merely because tree hierarchy is missing.

The useful next architecture unit is spatially bounded tree geometry with
screen-space-error selection and stable transitions, followed by measured
visibility/streaming costs. Camera visibility alone is insufficient: geometry
outside the primary frustum can still affect shadows and reflections. Each
consumer needs its own valid visibility/LOD policy, not global deletion.

meshoptimizer offers offline meshlets, simplification and clustered LOD tools:
https://github.com/zeux/meshoptimizer . It does not supply a complete renderer,
forest assets, engine streaming or a cross-platform FPS guarantee. No dependency
was added and no cluster/voxel pipeline is claimed implemented by this inventory.
