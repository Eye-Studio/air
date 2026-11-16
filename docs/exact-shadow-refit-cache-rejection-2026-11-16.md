# Exact Shadow Refit Cache: Not Admitted

The private candidate compares all Float32 input bits and reuses the borrowed
packet only for identical positions, UVs and model matrix. It invalidates before
calling the original refit, including when that call throws after partial writes.
No triangle reduction or change to the original BVH algorithm is involved.

Run `node tools/exact-shadow-refit-cache-probe.mjs` for the bounded synthetic CPU
probe: 30000 shared-vertex triangles, 20 warmup and 100 recorded iterations per
static/moving-matrix case, alternating reference/candidate ordering.

Initial observation (milliseconds, median / P95):

| Input | Original | Candidate |
| --- | --- | --- |
| Static | 0.7482 / 0.7884 | 0.1209 / 0.1251 |
| Changing matrix | 0.7572 / 0.9565 | 1.0175 / 1.2751 |

Changing-matrix median regresses about 34%. Ordinary integration was removed;
`engine/character/index.js` retains its original full refit. The isolated helper
is not imported by the application. Do not repeat this unchanged candidate or
claim the previously measured browser BVH cost is saved. These are synthetic
CPU observations, not actual-astronaut, full-frame, browser, native or GPU proof.

Correctness: 18 tests across exact-shadow-refit-cache.test.mjs and
character-cpu-refit.test.mjs cover exact copies, in-place changes, signed zero,
failure recovery, original packet equivalence and original validation fallback.
Six public documentation tests also pass. No deployment or runtime acceptance.
