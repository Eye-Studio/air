# Sparse Liquid Support Reference

GPU planning and exact-sum/corrected-index updates now exist; read
`docs/liquid-sparse-gpu.md` for the current implementation and actual evidence.
The checkpoint below is historical CPU evidence, not current GPU delivery.

`engine/water/liquid-sparse-support.mjs::planLiquidSupportTiles` is a bounded
CPU reference for future GPU sparse reconstruction, not a gameplay readback
path. Inputs are local f32 vec4 particles, count, pitch, supportRadius,
tileCells (2..16), maxTiles and maxReferences. Output is frozen metadata,
Int32Array xyz tile keys sorted z/y/x, and Uint32Array CSR offsets/indices.
Typed arrays remain mutable; freezing metadata does not freeze their contents.

Each tile owns tileCells cubed cells and (tileCells+1) cubed nodes. Node
coordinates use one global integer lattice, f32(f32(pitch)*index), so shared
faces have identical coordinates. One-node support halos ensure each copy
gets every possible contributing particle, including exact support boundaries.
The coordinator corrected the worker's original ranges, which could omit
contributors from a neighboring tile already present for another particle.
The diagnostic supports inclusive AABB coverage, not exact sphere culling.
Invalid/nonfinite/collapsed lattices, local-coordinate range and capacity
exhaustion reject explicitly; no truncation, pitch increase or iso change.

## Evidence And Limits

`node --test tests/liquid-sparse-support.test.mjs` passes nine cases including
all owning tiles for supported nodes, positive/negative exact dyadic faces,
edges/corners, strict CSR uniqueness, and exact/one-short capacities.
Cursor liquid-sparse-support-20261004-v1 completed91.168s/two files/no
violations. Codex Avicenna independently ran60 CPU cases/5548 supported
nodes, found test gaps rather than a remaining implementation defect.
Coordinator strengthened every-owner tests and corrected a misleading exact
boundary fixture. No independent post-refinement review or GPU planner proof.

Actual browser `/tests/glass-pour-gpu.html?capillary=1` now diagnoses the
committed GPU particles using this CPU reference. On RTX3060Ti it rejects the
existing dense surface at frame194: approximately281*14*272=1070048 nodes,
above1048576. The sparse reference needs929 tiles/2922 particle references,
677241 nodes including shared faces at the SAME8mm pitch/16mm support.
At t4s it needs450 tiles/328050 nodes. Console errors were empty.
Evidence: `.air-agents/glass-sparse-support-pour-20261004.json` and matching PNG.
These numbers establish diagnostic allocation/coverage, not reconstructed
scalar accuracy, elapsed GPU cost, mass conservation or a visible puddle.

Next integration must build tiles/CSR from committed particles on GPU, retain
sticky overflow and atomic publication, evaluate identical boundary values,
and supply a sparse ray/volume reader rather than pretend the old dense field
ABI understands tiles. Dense scalar sampling alone still loses isolated drops
and thin films at iso0.5; mass-aware reconstruction and joint solid clipping
remain separate requirements. Do not ship larger buffers, coarser pitch,
lowered iso or particle-sphere visuals as the requested fluid solution.
