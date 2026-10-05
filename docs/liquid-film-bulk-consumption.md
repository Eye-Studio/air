# GPU Bulk And Film Consumption

This is an integrated GPU building block, not ordinary glass-scene delivery.
The playable long-pour, optical puddle, joint publication and native gates remain
open. It must not be enabled as a scene fix by simply omitting the film group.

## Implementation

`rhi/liquid-film-materialize-gpu.mjs` and
`shaders/compute/liquid-film-materialize.wgsl` consume the authoritative compact
routing publication from `docs/liquid-film-routing.md`. Four ordered passes:
clear, validate, materialize, publish counts. Validation proves header/status
agreement, exact partition ownership of original IDs, ascending group IDs,
finite local bulk positions (w=1), and positive normal film volume (padding=0).
Inputs are read-only; inactive output tails are zero. Rejection zeros both groups
and emits counts `[0,0,0,2]`, not an accepted empty fluid body.

The owner returns capacity-sized `bulkPositions`, `filmDeposits` and a 16-byte
counts buffer `[bulkCount,filmCount,totalCount,rejection]`. Counts rejection is
**2**, not 1: sparse geometric `budget.w=1` already means legacy render tags.
Both arrays are STORAGE|COPY_SRC; no unaligned subrange binding or CPU count
readback is needed. Pipelines and scopes close before persistent allocations.
Caller serializes scratch use, submission, fences and private uniform retirement.
Destruction retains failed resources for retry.

`rhi/liquid-render-counts.mjs` seals GPU bulk count into each submission-private
sparse uniform. Support planning copies rejection into reserved control.w;
geometric field copies it into budget.w. Rejection2 invalidates both independently.
`rhi/liquid-sparse-support-gpu.mjs` and
`rhi/liquid-sparse-geometric-gpu.mjs` accept optional `counts`; host `count` is
then the maximum bound on the particle binding, not the actual GPU population.
The shader rejects GPU populations exceeding that binding. Dynamic counts cannot
combine with legacy render tags. The static path remains unchanged.

Zero bulk is legal: no occupied 3D tiles/nodes, but a valid field header and
current vessel pose still publish. This does not establish film visibility.
Parent joint publication must retain the film and its assigned volume alongside
the bulk field before ordinary scene adoption.

## Evidence And Limits

Actual WebGPU entry: `/tests/liquid-film-bulk-gpu.html`, existing browser2/tab14,
source4176. Same encoder runs routing, materialization, count snapshots,
topology and geometric field. Tests cover mixed groups, zero bulk with changed
pose, empty partition, bulk-only, root/NaN rejection after populated publication,
duplicate identity, bad film volume/padding/header, count exceeding host binding,
and recovery. Compare compact records/tails bitwise to CPU routing oracle;
verify full field rollback and pose. Poisoned inactive solver tails are ignored.
Final source passes12cases at capacity8 and14 at8192, including8192 film-only
and8191film/1bulk (5832 volume nodes). Console/GPU errors empty. Evidence:
`.air-agents/liquid-film-bulk-gpu-20261005.json` and
`.air-agents/liquid-film-bulk-max-gpu-20261005.json`; shader hashes are recorded.
This is population/storage validation, not a conservation/optical volume proof.

Targeted mock/assembly tests: `node --test
tests/liquid-film-materialize-gpu.test.mjs tests/liquid-sparse-gpu.test.mjs
tests/liquid-sparse-geometric-gpu.test.mjs` (31 pass). These are not GPU evidence.
Full dirty-worktree suite1777tests passes39.984s; build passes. A dirty-tree test
suite is not clean-checkout or public release evidence.

Open: consume the film with occupied 2D topology and shared dielectric ray
interfaces; joint pose/revision/volume acceptance; actual long483-particle Jolt
pour and matched frame times; native adoption. No capacity increase, solver
particle deletion, grid coarsening, or game-default activation in this milestone.
