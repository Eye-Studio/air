# Influence-local CPU skinning loads

## Method and invariants

engine/character/skinning.mjs loads the nine linear coefficients of each active
bone influence once for both position and normal. Translation is read only for
position:21 indexed matrix reads become12. No matrix composition, reordered
arithmetic, new pose cache, threshold change, topology reduction or allocations
in the production loop. Mutable matrices are consumed anew for every call.

tools/fixtures/character-skinning-6c125ce.mjs is a frozen scalar numerical oracle,
not another production skinning implementation. Normalized LF SHA256:
8da7b264129970ef707cb922d275e76b15f5d649457346fa017460b35e841062.
tests/character-skinning.test.mjs compares exact f32 position/normal bits for
real FBX idle/run/jump and TRS poses, in addition to the original Three oracle.
tests/character-skin-loads.test.mjs pins the oracle, witnesses actual read count
and covers mutable bone matrices/thresholds/zero weights. Extreme-normal
hypot fallback remains covered by character-normal-length.test.mjs.

## Verification

Full962 tests:961PASS/0FAIL/1SKIP; web build passes. Bounded Cursor reviewer
skin-load-review-20261015-66d1c8d3 finished70.096s/exit0, no edits or violations,
confirmed local coefficient loads, ran focused tests and Node benchmark. No
actionable source finding; no browser/native acceptance by that worker.

Reproduce `node tools/character-skinning-benchmark.mjs`:65691 authored vertices,
idle/run/jump retargeted onto the idle skeleton,80 warmup+240 alternating pairs.
Bit-compare outputs outside measured calls. Three coordinator batches gave
original/candidate medians2.5173/2.2717,2.5460/2.3202,2.5786/2.3345ms.
Approximately9-10% kernel savings on this Node host. NOT total character/frame
savings, native/M4 evidence, 100Hz or matched browser A/B speedup.

Actual Chrome appc722351b51/characterc3db37f5b4 fully ready at
2026-10-14T23:47:46.404Z; captured errors empty, ordinary Menu exit passed.
Same fixed Lab output1280x720/internal640x360 as previous CPU-subset capture.
Screenshot comparison excludes only UI rectangles [0,0,190,135],
[220,0,1100,95], [1120,0,1280,90], [0,490,480,720], [800,470,1280,720]:
567550 visible RGB pixels (including the full character) exactly equal.
Displayed 8-bit equality is not full HDR/animated/native/VR acceptance.
Primary evidence .air-agents/skin-load-runtime-20261015.json/png and
cpu-subsets-20261015.png. Candidate n120 total19.35/character6.15/BVH6.70ms,
GPU11.76ms with unstable p95; do not infer a browser speedup from these
unmatched scheduler conditions. Viewport override reset after Menu exit.

## Next bottleneck

The real browser's CPU BVH refit dominated packet construction before this
change (7.25/7.60ms). Full GPU refit already exists as an isolated candidate;
reuse its owned-topology/overflow/reduction work rather than duplicate it.
Donor is C:/Users/f-sai/.codex/worktrees/perf-web-release/gl (HEAD225a2072 when
inspected; RHI dirty). Never import its complete renderer wholesale. Keep full
94800 triangles and CPU alias semantics; require ordering before every ray
consumer, device/resource retirement, conservative GPU/raster bounds and fresh
animated all-scene/browser/native runtime gates before enabling by default.
Primary reference docs/character-refit-release-port-2026-10-10.md records older
CPU reduction but GPU increase; that is not acceptance of this new source.
