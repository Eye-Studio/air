# Specular Indexed Base Candidate Rejected

## Candidate And Decision

Only the dry compact Specular Expand entry was transformed: replace its
192-byte aggregate base load with direct loads of reflOrigin, reflDir and
useShaded, then use those locals at the same trace/leaf sites. Eligibility,
traceScene, all mathematics, all other entry/helper bytes, layouts, resources,
tile order and captured output remain unchanged. Two vec3 values and one scalar
are28 bytes of values; this is not a proven transaction/register saving.

`tools/specular-indexed-base-candidate.mjs` is an explicit research-only capture
transform. It is NOT imported by the game or shader build. It refuses existing
destination files. Tests independently reconstruct the expected entry and check
all remaining source bytes, metadata and binary payload, including odd lengths.
No production shader was edited. Do not promote or retry this exact candidate.

Vulkan RTX3060Ti621.14, authentic active-ground frame217 at788x559,
single-point-v3/cloudsOFF, all five Specular stages, captured12-tile schedule:

| Arm | Median GPU ms | Nearest-Rank p95 ms |
| --- | ---: | ---: |
| Original A | 19.086736 | 19.649536 |
| Indexed Base B | 19.171344 | 20.225440 |
| Original A | 19.034528 | 19.712832 |

Candidate is0.44%/0.72% slower than the two controls, with worse p95; control
median drift is-0.27%. It fails the5% median-gain/no-worse-p95 gate. No DX12
candidate trial or production/full-scene rollout is justified by this result.

All60 checked outputs share unpadded SHA-256
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`.
Every draw was poisoned and fully read back, with zero nonfinite values. This
is native-output identity, NOT browser equivalence: every draw still differs
from the original browser output in460 halfwords, maximum0.087890625, and the
executable exits1. No browser-reference criterion was relaxed.

## Method And Limits

Each arm uses the SAME executable, all20 draws retained; first4 are warmup and
remaining16 determine the table. Median averages the two middle values; p95 is
nearest-rank, hence max for16 samples. Each checked draw follows16 untimed
same-schedule reheat passes. Whole grouped Specular timestamps exclude restore,
reheat, poison uploads and readback copies. This is NOT whole-frame FPS, a
portable benchmark or current-public-source acceptance.

The measured early reheat protocol restores inputs BEFORE reheat. Independent
review identified that warmups could otherwise supply intermediate scratch.
The final reusable tool now restores ALL captured inputs AGAIN after reheat,
before mutation/poison/timed work. This hardening was made after the rejected
A/B/A and is not silently claimed as its measurement protocol. No rerun of a
failed candidate is justified. A separate final2-draw/reheat1 smoke retains
exactly the same native output hash/460browser differences; it is not another
cost gate. Final default2-draw/reheat0 Compose omission still detects all1761968
NaN output halfwords and exits1. Raw logs and executable hashes are in
`docs/evidence/specular-indexed-base-20261106/receipt.json` and adjacent logs.

Reusable diagnostic additions in `native/src/bin/specular-replay.rs`:
`AIR_REPLAY_REPEATS`2..32/default2, `AIR_REPLAY_REHEAT`0..16/default0, one shared
timed/untimed encoder and per-draw unpadded output SHA. Invalid counts reject
before capture allocation/GPU creation; invalid-Unicode variables are not
silently ignored. Default schedule and strict browser failure are retained.

Final checks:19Rust tests pass; targeted Node21pass/2skip/0fail,2.409s;
offline all-target check passes0.63s; build passes. The Node skips are existing
optional Naga availability gates, not runtime success. No full Node/browser
build repeated because production modules/assets/shaders are unchanged.
One bounded Codex worker authored8candidate tests and reviewed the replay
changes; closed. No Cursor retry, new window, browser workaround, power,
counter, driver or security setting change. All owned GPU/build handles ended.

This closes one copy/liveness hypothesis, not Earth performance. Remaining
hot work is generic secondary terrain/body queries and solar/atmosphere work.
Next work must change the actual expensive algorithm/owned source domain with
its image/cost gates, or diagnose the browser/backend numerical discrepancy;
not rename or repeat this aggregate-load substitution.
