# Exact Gather Optimization: Closed Outcomes

## Trials

Two changed algorithms were executed on Dawn D3D12, serialized under the
existing 6GiB job /120s /4GiB free-memory /256MiB artifact guards.

Unrolled traversal expands the four lane operations with constant indices and
lane-local guards, preserving arithmetic and accumulation order. All32 coherent
mixed/faint output packets are byte-equal to the retained baseline;64 quality
controls pass. At960x544, mode medians11.7965/15.8269/8.42138ms and p95
18.8088/16.9738/10.1581ms show drift and no sufficient cost result. These are
separate component runs, not paired A/B/A or a proven speed ranking.

Tiled traversal shares16x16 source cells among8x8 destination groups, using
12296 bytes of workgroup storage. Radii remain f32; original f16 RGB is packed
losslessly in shared u32 words. Uniform barriers include partial destination
groups. Virtual border offsets remain distinct from clamped texture loads.
64 controls pass; reordered accumulation is not globally bit-exact.
Mode medians27.9183/24.3466/24.4777ms, p9529.2291/24.9692/24.576ms reject it.
Shared memory and extra traversal do not imply a speedup. No hardware occupancy
or compiler-ISA evidence establishes the precise reason for this regression.

Initial tiled validation found WGSL reserved identifier `active`; it was renamed
before execution. The harness now records compilation message text instead of
opaque GPUCompilationMessage objects. All accepted receipts have zero errors.

## Retention And Removal

`docs/evidence/dof-{unrolled,tiled}-{mixed,cost}-20261107/` retain source,
readbacks, input packets, timestamps and hashes. `packets.json.gz` carries raw
binary data; packet-index records original extents and hashes. The five tests in
`tests/dof-exact-optimization-receipt.test.mjs` authenticate and decode receipts,
verify quality/invariance and recompute timing summaries.

Both candidate generators were removed from shipping engine source. Their exact
WGSL can be replayed with `tools/dof-coherent-gpu.mjs` or
`tools/dof-final-chain-gpu.mjs` using `unrolled`/`tiled` arguments. No browser
query, native export or runtime default activates them. The existing coherent
QA candidate remains cost-rejected. Do not rerun these unchanged variants or
merge them into the runtime because a numeric quality gate passed.

After removal, tracked shader/RHI/native/browser modules match the prior commit
exactly. The focused DOF cohort passes136/136, and both modified replay tools
pass Node syntax checks. No new production build or native runtime validation
was needed/performed for archive-only tooling; prior runtime acceptance limits
remain unchanged. No GPU jobs were left running.

## Next Architecture

Primary reference: [AMD FidelityFX Depth of Field](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/depth-of-field/).
Its documented approach combines CoC-aware reduction, dilated tile bounds,
classification, near/far handling and ring/mip selection to reduce sampling
work. It also documents approximations for missing background information.
This suggests changing work complexity, rather than more exact exhaustive
traversal optimizations. This is our inference, not a claim AMD code is ported.

Next implementation should expose a bounded quality/sample policy with tile
classes and depth-aware source admission, using the existing exact operator
only as a reference. It must retain current thin-lens units, HDR ordering,
per-eye rectangles, reactive history and Off/resource/compile contracts.
Required comparisons remain filled-disc shape, phase/mixed-CoC/energy,
foreground silhouette and ordinary motion/occlusion, plus stable paired
component timings and actual game acceptance. Sparse rings or a visually
prettier but energy-losing approximation cannot waive those gates.

No production fix, deployment, ordinary FPS, native/XR or full-goal completion
is established by this milestone.
