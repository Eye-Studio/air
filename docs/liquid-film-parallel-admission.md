# Parallel Film Plan Admission

Local candidate, 2026-10-05. Not a public water release or native acceptance.

## Implementation

`shaders/compute/liquid-sparse-film.wgsl` replaces serial whole-directory and
whole-deposit validation with eight ordered passes:

1. `clearSparseFilmField`: reset status and candidate capacity words.
2. `prepareSparseFilmField`: scalar ABI/count/budget checks and current GPU pose.
3. `validateSparseFilmTiles`: one lane per tile; ordered keys, contiguous nonempty
   CSR, strictly increasing valid IDs, work limits, exact float32 lattice and
   candidate directory. No lossy hash or omitted lattice check.
4. `validateSparseFilmCoverage`: one lane per active deposit; validate metric and
   outward support range, then binary-search every expected tile/ID membership.
   Atomic status word1 sums the exact expected pair count.
5. `admitSparseFilmPlan`: compare the sum with the producer's reference total,
   then reset word1 before reconstruction. Missing, extra and spatially stale
   membership reject rather than truncate or rebuild silently.
6. `reconstructSparseFilmField`: unchanged compensated kernel and node visits.
7. `validateSparseFilmField`: original final node/tile/visit counters.
8. `publishSparseFilmField`: whole-capacity success or frozen rollback.

`rhi/liquid-sparse-film-gpu.mjs` uses separate compute passes with one immutable
48B uniform and the original eight storage buffers. Layout/model4/header32,
numeric kernel, pitch, derivative definition, publication and owner lifecycle
are unchanged. Input provenance remains the caller's immutable-snapshot contract.

Coverage cannot overflow: at most8192 deposits *32768 pairs =268435456; final
reconstruction visits at most32768 *289 =9469952. The global comparison still
bounds an accepted plan to the reference budget. Empty film keeps current pose
and zero nodes/tails. Error masks on multiply malformed inputs need not match
serial validation bit-for-bit: parallel early-outs and earlier pose validation
can change which fault bits are collected; acceptance/rejection is preserved.

## Evidence

`tests/liquid-sparse-film-gpu.html`:16 actualGPU oracle cases pass, including
healthy malformed missing/interior/extra/wrong-ID/stale plans,8192 deposits and
32768 references, exact metadata/tails and entire-field rollback. Numeric sample
tolerances are unchanged. Local evidence:
`.air-agents/liquid-film-parallel-field-gpu-20261005.json`.

`tests/liquid-film-joint-gpu.html`:17 actualGPU paired cases pass, two optical
entry/exit rays and128px render; console errors absent. Evidence:
`.air-agents/liquid-film-parallel-joint-gpu-20261005.json`. This does not prove
overlapping union boundaries, clipped visible volume or interactive spill.

Cursor ad20f4bb completed110.57s/one allowed test file/no violations. Coordinator
corrected one tile-stage assertion: CSR span/ID validation belongs to tiles,
binary membership search belongs to deposit coverage. All11 field-host tests and
11 parent tests pass. Codex Lovelace found no acceptance/rollback defect in the
source/caller review, reported error-mask and provenance limits, and closed.
Full1845 JS tests pass42.271s; build passes. These are not GPU performance gates.

## Remaining Gates

Actual1200step483-Jolt10s pour completes32.7554s/0.305293x, versus the previous
40.2381s/0.248521x run:18.6% lower wall time, still not realtime. Step1199 summed
pass time falls36.306944ms to24.903680ms. Four new admission-stage readings are
zero at this timestamp resolution; that does NOT mean zero GPU cost. Local
evidence `.air-agents/glass-film-gpu-profile-parallel-20261005.json`, no rejection
or console GPU errors. Same particle count, solver, pitch and kernel are retained.
Next measured costs: sparse enumeration3.87ms, floor density3.80ms, paired
admission3.15ms, bulk publication2.42ms at step1199. Do not infer game FPS from
simulation ratio or summed passes. Public/native integration, clipped mass, union continuation,
visual puddle and game cadence remain open.
