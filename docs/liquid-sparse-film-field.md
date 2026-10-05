# Sparse GPU Film Field Candidate

Local 2026-10-05 field/coverage candidate. NOT a playable pour fix or public release.

Latest parallel admission supersedes the serial preparation details below:
`docs/liquid-film-parallel-admission.md`. Eight separately ordered passes,
per-tile/per-deposit exact validation, temporary pair counter/reset barrier;
16GPU field and17GPU pair cases pass. Numeric kernel/pitch/rollback unchanged.

## Latest Coverage Acceptance

Cursor liquid-film-coverage-20261005-v1-8001f3bd completed332.681s, five allowed
files and no violations. Planar support range is now factored into
liquid-sparse-support.wgsl:sp_planar_range, reused by the planner and transplanted
into film assembly. The assembler requires field/film/support/surface sources;
directed outward sums, corrected lower-index and inclusive halo remain shared.
prepare first bounds expected deposit/tile pairs by32768, then binary-searches
each required tile and original ID. Sorted uniqueness plus equal expected and
published reference totals proves exact current spatial membership, without
full node/deposit scans or a lossy hash. It does not prove revision identity;
caller must retain immutable coherent same-encoder inputs until acceptance.

`tests/liquid-film-coverage-fixtures.mjs` constructs structurally valid, healthy
status negative controls. Before patch GPU accepted a plan missing one of two
active contributors; evidence liquid-film-coverage-before-20261005.json.
After patch16 actualGPU cases pass: missing contributor, interior tile, extra
tile, wrong ID and stale spatial range all reject with full field rollback.
Maximum8192active film deposits/4tiles/32768refs/324nodes/2654208visits passes.
Evidence `.air-agents/liquid-film-coverage-final-20261005.json`, console[].
Unchanged bulk/film chain17actualGPU cases at8192 passes after shared planner
refactoring; evidence liquid-film-coverage-bulk-20261005.json.61focused,
1811dirty-tree JS42.307s and build pass. Field/source checkpoint
8c1ca2555d7fdb8b3d0f352181e65c38a98e23b5 pushed and remote verified on
codex/liquid-capillary-coupling; normal HEAD/index preserved. No public release.

`engine/water/liquid-film-field-metrics.mjs:measureSparseFilmGraph` integrates
unclipped bilinear cells using actual corrected f32 lattice widths, not nominal
pitch squared, and rejects incoherent duplicate nodes/tiles. Fine2mm authored
483case error is about0.0025%; coarse8mm8192case error about1.46%. These are
unclipped authored graph diagnostics, not optical/physical volume acceptance.
Do not coarsen or silently rescale to claim conservation. Read
`docs/liquid-film-optical-integration.md` for Franklin's closed source-review
handoff: real ordinary consumer still model3-only, union media/intersections,
joint pair publication and clipping remain necessary before a scene switch.

## Method And Contracts

`engine/water/liquid-film-source.mjs` extracts the authoritative compensated
height/slopes core from `shaders/compute/liquid-film.wgsl`, rejects unexpected
declarations/bindings and namespaces it. No second film kernel.
`engine/water/liquid-sparse-film-reference.mjs` creates the independent CPU
packet on the same corrected f32 lattice, with explicit per-tile/total budgets.
Assigned volume is summed from deposits, not an unnecessary off-grid query.

`shaders/compute/liquid-sparse-film.wgsl` and
`rhi/liquid-sparse-film-gpu.mjs` consume the planar support CSR. Uniform48:
u32(depositCapacity,referenceCapacity,tileCapacity,nodeCapacity),
f32(pitch,radius,floorY,tileCells),
u32(perTileVisits,totalVisits,outputWords,0). Nine bindings, eight storage.
Active count comes from plan header3, not host capacity; mode2 required.
Five ordered passes clear/prepare/reconstruct/validate/publish. Output model4
header32 words, four-word tile directory, nodes[H,dHdx,dHdz,0]. Pose words16-27.
Duplicate tile-edge nodes use the same global lattice. Empty film publishes
current pose; detected failure restores the entire previous publication.
Uniforms are immutable per encode; caller owns fences and submission.
Retryable destruction retains failed resources and preserves initialization
or encode cause via AggregateError/retireResources.

## Numerical Discovery

Actual negative unequal-volume witness query[-.032,-.042],
deposits[-.04,-.03,2e-6,0,-.031,-.034,1e-6,0] failed unchanged tolerance
2e-8+2e-5*abs(expected). GPU slope -0.0006809732876718044 versus
CPU -0.0006810100167058408. The original full sampler produced the same
wrong result: not a sparse lattice error. Explicit fma boundaries in TwoSum
did not fix it and were removed. Product residual now uses mantissa-split
products (mask0xfffff000) rather than relying on fma(a,b,-roundedProduct).
This fixed the witness without changing the kernel or acceptance tolerance.
Regression lives in `tests/liquid-film-browser.mjs` and the sparse GPU fixture.
Precision is not exponent range or all-vendor acceptance.

## Evidence And Open Findings

Cursor bc027475 completed361.802s, three allowed files, no scope violations.
Coordinator integrated shared assembly/oracle/browser fixture and retry cleanup.
Codex Ohm source review found incomplete CSR acceptance and nonretryable disposal.
Disposal fixed with regression; reviewer closed. Initial incomplete CSR finding:
sorted/monotonic IDs and matching status do not prove contributor completeness
or same-revision deposit/plan provenance. Spatial coverage is now protected by
the latest acceptance above; same-revision publication remains caller-owned.

`tests/liquid-sparse-film-gpu.html` actual GPU ten cases pass, including
483 authored deposits,272tiles,4964references,22032nodes,402084visits,
maximum sampled error1.14e-13; failed plan, bad pose, subnormal volume,
total-work rejection and healthy recovery. Evidence:
`.air-agents/liquid-sparse-film-gpu-20261005.json`, console errors empty.
This uses the real planner and field in one encoder, not a physical pour.
Full sampler16 actual GPU cases pass, including the added cancellation case;
evidence `.air-agents/liquid-film-split-products-gpu-20261005.json`, console[].
28 focused host tests, full1807JS40.320s and npm build pass. These are dirty-tree
checks, not clean public-release acceptance. Native, optical interpolation,
clipping, visible-volume error, joint bulk/film publication, full483Jolt long
pour and simulation/render cadence remain open. No scene-default switch,
public deployment, Telegram diagnostics or accepted feature checkpoint here.

Next: film ray/dielectric interface and joint frame/pose/revision/volume gates,
followed by actual long pour and measured cadence. Do not hide missing film
or coarsen the fluid to claim that overflowing reconstruction is solved.
