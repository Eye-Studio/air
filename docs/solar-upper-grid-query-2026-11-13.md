# Interval GPU upper-grid query

OFF numeric component, not renderer integration. CPU grid snapshots are detached
copies. `solar-upper-grid-packet.mjs` packs160-byte frame/8-byte cells: original
F64axes/origin become outward F32 intervals, occupied depths round upward;
empty cells have explicit state0. Grid min/cell coordinates must be exact F32.
Budgets cap dimensions4096and total1M cells. Source identity/world completeness
are NOT authenticated by this packet; host generation ownership is still required.

`solar-upper-grid-query.mjs` reuses the existing modeled F32interval core.
Receiver projection, grid division and possible footprint are interval-valued.
All possible cells (at most2x2) must be clear. Border uncertainty, excessive
footprints, invalid local domain, dimensions, tags, cell states and nonfinite
values return false (UNKNOWN), never blocked. Selected stored-depth comparison
uses the receiver's LOWER depth versus the cell's UPPER bound.

Actual RTX3060Ti/D3D12 child29688 completed0 in1.385537s with no GPU errors.
Nine positions across5scenarios (45results) cover positive clearance, depth
ties/oneULP, cell edges, empty regions, out-of-domain/NaN, badtag/width/state/axis.
Explicit free cases returntrue; no false-clear against supplied-box CPU oracle;
all corrupted scenarios returnUNKNOWN. OneULP geometric clearance deliberately
remainsUNKNOWN. Every output-tail sentinel survived. All5owned buffers destroyed.

Archive `evidence/solar-upper-grid-query-20261113/gpu.zip` retains actual WGSL,
frame/cell/case bytes, all5raw GPU outputs, terminal receipt and source snapshots.
Replay recomputes packet bytes/CPU oracle and verifies every recorded output.
Independent source review found no layout or unsafe branch defect, while noting
caller obligations for coordinateOrigin and genuine empty-cell/source coverage.

No complete planetary/rounded-WGSL height/caster coverage, actual atmospheric
rays, performance measurement, native/Metal/mobile or full-RHI acceptance.
sourceCoverageCertified and gpuCertified remainfalse; numerical fixture success
is NOT permission to skip an engine visibility query. Next connect a certified
source/domain and generation owner, validate actual positions and frame cost.
