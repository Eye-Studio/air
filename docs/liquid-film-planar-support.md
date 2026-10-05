# Planar Film Support And Indexed Evaluation

This advances the missing puddle surface, but does not yet render it in the
ordinary glass scene. Long-pour, optical volume, wetting and native gates stay
open. Previous GPU materialization remains described in
`docs/liquid-film-bulk-consumption.md`.

## Shared Planner

`engine/water/liquid-sparse-support.mjs` and
`shaders/compute/liquid-sparse-support.wgsl` share the existing sparse support
method with optional `planarFilm=true`. Input is `[x,z,volume,0]`; only x/z are
spatial coordinates. Volume must be positive normal; padding is zero; footprint
must resolve both coordinates at32*f32eps. World-local support stays within4096m.
The former3D mode and its default metrics remain unchanged.

The planar mode occupies a single y-tile0. It uses the same conservative
directed support faces, corrected global-f32-lattice indices, one-node halo,
bitonic ordering, compact CSR and frozen rollback. Boundary nodes retain all
contributors in each owner tile. No simulated particles are merged or removed.
Nodes per planar tile are `(tileCells+1)^2`, rather than cubed. Tile directory
still has `[tileX,0,tileZ,startRef]`; CSR IDs refer to compact film records.

`rhi/liquid-sparse-support-gpu.mjs` freezes mode in parameters. Existing48B
uniform uses metrics.w=2 for film,0 for bulk; output headerword7 matches. Reserved
control.w remains the rejection gate. In GPU-count mode the planner snapshots
counts word1 (filmCount), not bulkCount, into every private uniform. Shared
`rhi/liquid-render-counts.mjs` implements the sealed count/rejection copies for
both modes. Geometric3D consumers reject planar metadata at the host and shader
boundaries; they must not treat the film index as a volume grid.

## Indexed Height Oracle

`engine/water/liquid-film-index.mjs` builds a private frozen CPU index for
diagnostics/reference. Query membership uses the corrected global lattice and
the conservative tile CSR. It evaluates the authoritative normalized compact
kernel and slopes from `engine/water/liquid-film.mjs` on local contributors.
No new height law, coarse interpolation or radius-dependent mass adjustment.
Input/spec snapshots and copied public diagnostic arrays prevent outside
mutation from changing the private sampler. Query admission still applies even
when the occupied set is empty. Provably outside-support queries return zero
before lattice conversion (independent-review regression atpitch.0001/query1000m).

Authored483 spread deposits withR=.016m/pitch.002m:272occupied tiles,
5100references/22032nodes;483query samples examine12075candidate contributions
instead of233289. Height/slopes match the full CPU sampler exactly; assigned
volume remains unchanged. These are authored diagnostics, NOT a physical pour,
GPU timings, FPS or visible-volume conservation evidence.

## Verification And Remaining Work

`tests/liquid-planar-support.test.mjs` checks all boundary owners, negative
coordinates, volume-as-attribute, invalid records, exact active counts and483IDs.
`tests/liquid-film-index.test.mjs` compares full height/slopes, frozen ownership,
empty/outside behavior and the independent-review distant-query regression.

Actual WebGPU entry `/tests/liquid-film-bulk-gpu.html?film=1&capacity=8192`
runs routing, materialization, bulk planner/field and planar film planner in one
encoder. Compare entire2D CSR/tails to the independent BigInt-f32 CPU oracle;
verify count word1, zero film/bulk, failed-producer full rollback, negative floor
coordinates,483spread records and8192 film records. Use the existing browser tab.
This proves indexed support/count consumption, NOT GPU height or optical rays.
Final17 actualGPU cases pass, errors/console empty.483spread floor records occupy
25tiles/1677references;8192 coincident records exactly fill32768references.
The900-separated-record tile-budget rejection retains the entire prior plan;
retained header counts are NOT the failed next required counts. Bulk accepts
its empty field in that case, so joint two-group publication is still mandatory.
Evidence `.air-agents/liquid-planar-max-gpu-20261005.json` includes shader hashes.
34 focused tests and1791 full dirty-worktree tests pass (40.622s); build passes.
Neither dirty-tree tests nor the authored GPU fixtures prove clean release,
native execution, physical spreading or playable long-pour acceptance.

Cursorfa359ad0 completed208.446s/three allowed files/no violations. Coordinator
integrated precision guard, strict mode type and shared count-copy helper.
Godel read-only review found the distant-query issue; fixed with regression.
No ordinary mode switch, capacity increase, grid coarsening or public deployment.

Next: GPU indexed film height/normal field using the same numerical kernel;
ray/dielectric interface, clipped footprint and joint bulk/film pose/revision/
assigned-volume publication. Then real long483-particle Jolt pour, visible puddle
and matched simulation/render timings; native adoption. Do not enable bulk-only
rendering and call the missing water fixed.
