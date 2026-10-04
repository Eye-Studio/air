# Static spatial boundary neighborhoods

## Current Source And Contracts

The current neighbor ABI is64B, not the historical48B packet. Authoritative
packer: engine/water/boundary-neighbor-parameters.mjs. Uniform vec4s are
control(count,sortCapacity,maxEdges,maxVisits), metrics(h,width,radius,0),
sort(k,j,countF,mode), cache(neighborWords,fullRawCapacity,fluidRawCapacity,0).
Mode0 is full cell sorting, mode1 is the historical dynamic brute scan,
mode2 is spatial static reuse. All modes use the same shared WGSL source:
shaders/compute/liquid-boundary-neighbors.wgsl. No copied force kernel.

Bindings remain nine/eight storage. Cached offset packet: n+1u32 offsets,
then four bitwise position words per B. Indexed cached neighbor packet:
neighborWords CSR capacity, then fullRawCapacity sorted vec4i cell/ID records.
RHI validates exact byte layout, count/countF, support, epoch, usage and aliases.
Cache must come from admitted complete topology and remain frozen until the
caller fence; mutable raw metadata alone is not a completeness certificate.

Cold preparation GPU-copies the full sorted directory and CSR plus solid
snapshot once. CurrentF cells are binned/sorted every step, padded to power2F:
captured483F sorts512records/45bitonic dispatches, not65536/136dispatches.
Cached oldF records participate in directory ordering but are filtered from
candidate physics. Bin checks cached keys strictly sorted, IDs in range, B
cell classification and unchanged four-word B positions. Atomic membership
counts require every cached B exactly once before its slot becomes a row count.
The sorted-but-missing-B negative control demonstrates why ordering alone is
insufficient. Changed geometry/rebase/order/support/count invalidates the cache.

bn_spatialReuseRow is one shared count/fill traversal: F queries27currentF
cell ranges plus27cachedB ranges; B queries27currentF ranges plus its cachedBB
row. A55-lane bounded minheap merges IDs into sorted unique output. OldF
records are filtered and charged to the visit budget. All current distances,
densities, four-coefficient energy forces and solid reactions are fresh.
No fixed row cap, no dropped background force and no CPU graph/readback
between graph and force dispatch. First/last diagnostic graphs are separate
from the actual compute consumer. Whole failures retain the rejection sentinel
and restore frozen forces bit-for-bit.

## Block Prefix And Ownership

Nine phase families: clear, bin, sort, count, block scan, block-prefix scan,
offset addition, fill, finalize. Block scan is64lanes with six Hillis-Steele
steps and barriers separating reads/writes. Inactive lanes contribute zero.
Pre-barrier admission reads ONLY uniform metadata/array lengths, never a
concurrently changing failure flag or cached storage contents. Rejected row
values still reach barriers. Row counts bounded by n give block sums at most
64*65536=4194304, safely positive i32/u32. A serial scan of at most1024block
totals checks maxEdges BEFORE addition; final offset addition is also guarded.
Empty input dispatches one zero block and writes offset0=0.

Block totals/prefixes occupy raw scratch after sortCapacity, avoiding another
storage binding. RHI allocates cap*16+ceil(cap/64)*16. rawBytes exposes ONLY
the directory bytes for cache copying, never prefix scratch. Final force
offset view remains exactly(n+1)*4. Caller owns submission, immutable stage
uniforms, serial scratch use and retirement after its own fence. The owner
does not submit or map. Cached snapshots are not independently published state.

## Actual Acceptance And Limits

Reuse existing browser tab for
tests/liquid-boundary-energy-gpu.html?csr&rhi&neighbors&captured&staticReuse&staticIndex.
SameIAB2/tab8 passes46actualWebGPU cases, errors[]/console[]. Captured geometry
has483F+51321B; moved11mm F yields4404816edges/maxdegree124 and maximum
force error1.5571e-9N against fresh independent f64 oracle. Small moved cases
at origins+/-1000m pass. Dense700 has490000edges without truncation.
Five disconnected-B exact-edge-budget cases cover n1/63/64/65/65536; n0 is
covered by the existing empty case. Maximum case passes65536self edges and
zero force exactly. Edge/visit/domain, staleB, malformed cache, invalid index
ID and sorted-but-missing-B controls reject whole graph/force publication.
Large-cloud physical completeness remains24sampled rows, not universal f32 proof.

The65536case exposed an oracle adapter overflow: logical n*n=2^32 was cast
to u32 before the legacy force validator. tests/boundary-energy-csr-fixtures.mjs
now retains a JS numeric array AFTER checking actual CSR counters. Actual GPU
counter remains edges, not n*n. tests/boundary-csr-max-count.test.mjs retains
the witness and rejects an incorrect CSR count; force tolerances are unchanged.

Append &gpuProfile:5warmup+30samples,13nonoverlapping intervals (four force
plus nine graph families). Persistent neighbor pipelines/scratch and one cold
cache seed/snapshot are reused. All35force frames are checked AFTER the timed
loop; first/last topology buffers independently read/validated. This removes
per-frame compilation and heavy CPU validation gaps, without removing force,
reaction, tail, counter or graph checks. Timed intervals exclude uploads,
readback/diagnostic copies, cold preparation, pressure, reconstruction and optics.
Snapshots are stationary benchmark geometry, NOT gameplay timestep/FPS proof.

Matched same-shader89...persistent profiles: mode1brute median28.114944ms,
p9528.442624ms; mode2spatial median10.289152ms,p9511.075584ms.
Repeat spatial median10.354688ms/p9511.206656ms supports this bounded result.
Final1486JS tests39.985s pass; ten focused owner/oracle tests plus the
maximum-count regression pass. Pro assembly passes, not native compilation.
Do NOT compare these as identical instrumentation against earlier reseeded/CPU-validation
profiles (spatial serial34.996ms and blockscan50.070ms). GPU privacy quantizes
cheap intervals to zero; zero is not absent work. Matched benchmark shader SHA256
(before the final enum-comment correction; numerical source unchanged):
8910222651280a49fd43b64bb3cb9fe8a9c6b934ee05e5aba1c545b871e8673c.
Final46-case compiled source after the enum-comment correction:
457f756b23c3e2f7711c73b75c836016690546056a14c813d9b83e47c71fe762.

Evidence under.air-agents: boundary-static-spatial-final-gpu-20261004.json,
boundary-static-spatial-persistent-{timing,brute}-20261004.json.
Repeat artifact: boundary-static-spatial-persistent-repeat-20261004.json.
Historical max-counter-failure and serial/blockscan timing artifacts retain failed oracle
and instrumentation evidence. Cursor6babbc74 terminal timeout300.694s with
no changes; no paid retry, coordinator implementation. Hegel bounded source
reviews found no concrete spatial or prefix defect under the caller contract;
closed. Reviews are not GPU acceptance. Runtime evidence comes from the page.

Native GPU builder/physics scheduling, mass-aware root kick, moving-glass
boundary generation and rigid reactions, pressure/CCD convergence, visible
films/puddle/pouring and real scene cost remain open. This candidate is not
wired into the game and not publicly deployed. Keep full parity/world/geo/audio
and refactoring gates intact. Next address actual force-N coupling and measured
scene pressure/contact cost; do not replace gameplay delivery with benchmarks.
