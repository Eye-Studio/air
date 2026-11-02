# Exact Point Height Texture Candidate

Research-only. The original broad game/native/world/performance goal remains
open. No ordinary source registration or default selection is changed here.

## Material Delta And Gate

Instead of approximating geometry or atmosphere, change only the four point
height payload loads in `pointHeightSample` from storage buffer reads to integer
`textureLoad` from a true-grid r32float texture. Keep f32 values, manual bilinear
mix arithmetic, descriptor reads, bounds/capacity guards, source blending,
normals and root solver unchanged. No sampler, filterable-float feature,
quantization, hardware bilinear approximation or texture radiance cache.

The first unexecuted draft mapped all73 buffer loads into a flat2048-wide
word atlas. Source audit narrowed the actual FIRST GPU trial to the real513x513
point grid: moving headers into image loads is unnecessary and a flat word
atlas destroys the point grid's two-dimensional locality. The unexecuted generic
scalar draft was removed before checkpoint; it is NOT the timed candidate. No measured gate
was retuned to make this choice; the cost limits below predate GPU execution.

Both arms install the COMPLETE current terrain module into the old captured
fixture, apply the current single-point specializer AND published exact point
projection fusion, then prune. This is current field math on historical inputs,
not a claim that the historical capture is the current ordinary game workload.
Source must use the admitted single-point profile. Multi-point/unknown source
and stale/mismatched texture generations are not production-admitted here.

Predeclared component gate: all3523*16 output words raw-bit exact, float results
finite, each completion marker exact. GPU upload/copy proof must compare EVERY
texture byte against independent queue poison, with padded rows excluded.
Paired timestamp batches:16 samples x8 dispatches,4 warmups,alternatingAB/BA;
recompute medians from raw samples. Candidate median <=90% and p95 <=105% of
baseline. Failure stops the method before broad game integration. A component
win would still require actual whole-frame/HDR/moving/source-owner/native gates.

## Captured Input Identity

3418 recorded positions +105 geographic/altitude controls. Captured shader hash
is checked, as are uniform496B/leaves3418*384B, logical v3 size,64 zero storage
padding bytes and the current single-point packet schema. Raw relief, uniforms
and leaves hashes are pinned to the already executed prior range fixture.
The old receipt's CPU packetSHA is NOT the raw rebased GPU binding hash; the
initial strict comparison correctly rejected that mismatch. We did not weaken
the check: actual binding bytes are instead pinned to the prior execution
receipt, with both historical CPU and actual logical/raw GPU hashes recorded.

`gpu-texture-fixture` is a separate bounded headless Vulkan diagnostic imported
from the earlier exact-buffer executor and extended with optional sampled R32
inputs, per-arm bind groups, Naga-derived explicit unfilterable layouts and full
byte roundtrips. It does not open a window or replace the old executor binary.
The old executable SHA4944ce59dc24777524b02197dab56d5d006c02df24571e562095b0770cba0e83
must remain unchanged, preserving past execution receipts.

## Actual Result: Cost Rejected

RTX3060Ti/NVIDIA617.42/Vulkan, a new headless child process per signed run.
The actual R32 upload/copy proof checks all1052676 live bytes; padded readback
row size2304B versus2052B payload,0 mismatches. Both original/candidate results
have56368 exact words/0 invalid. Texture zero-data controls complete all markers
but FAIL equality, so this was not an unused texture or all-canonical fallback.

| Query Workload | Buffer Median ms | Texture Median ms | Ratio | p95 Ratio |
| --- | ---: | ---: | ---: | ---: |
| Normal-offset diagnostic |.574708|.571918|.995145|1.173248|
| Captured leaf ro/rd |.872552|.899170|1.030506|1.141874|

The first legacy numeric fixture computes new downward rays from captured
POSITIONS. It is not a replay of the recorded directions. That limitation was
found before treating it as the final decision. The subsequent captured corpus
uses the original3418 leaf ro/rd without renormalizing/repositioning;105 other
geographic cases retain their authored normal-offset controls. Same data,
texture dimensions, math and fixed cost limits; a different REAL ray workload,
not field-size/quality-threshold tuning. Both source-specific cost gates FAIL.
Stop this implementation; no renderer/RHI resource/default integration follows.

Captured zero-texture control:27344 differing words,including ALL3418 captured
root distances,invalid0/completion3523/errors0. This proves that the actual root
path consumed the point payload, not only diagnostic height values. Normal-
offset zero control also detects27344 differences. Their timings are NOT feature
performance because the data is intentionally wrong. GPU clocks were not locked;
absolute times across separate jobs are not directly comparable. No current-game
FPS, global memory bottleneck or universal hardware conclusion follows.

Captured baseline/candidate creation1769.6123/1706.2601ms is cache-uncontrolled
and only for the small field kernel, NOT production shader startup. Native
build PASS53.53s, six Rust tests PASS. Final eight focused JS checks PASS;
full2987tests/2960PASS/27skip/0fail91.051s preceded the captured-ray selector/
root-difference reporting additions, followed by the eight focused tests and
actual captured positive/control execution. No full-suite-after selector claim.
Active default WGSL validated through the native build; both fixture modules
also passed standalone Naga before original execution. No web build, browser
scene or native game run; those entrypoints/defaults were not changed.

All fresh UUID reports/execution receipts and raw timing arrays are in
`docs/evidence/terrain-word-texture-2026-11-02/`. New executor SHA
e9befbac8765d4b95dec0b5fc77a168753a9d60ac95b242fe9d1eb41b1f7c8e6;
old protected executable hash remains4944ce59... unchanged. Independent Sagan
added native extension/six Rust tests/seven verifier tests and reviewed the
source. Coordinator corrected the verifier so an undetected negative control
can NEVER return overallPASS; regression test covers it. All workers/jobs done.
Cursor circuit breaker kept; no paid retry or new server/tab/window.

## Important Replay Scope

This tests the CURRENT terrain-subquery helper, not the complete recorded
nearest-scene hit (masks, other objects and shader source selection are absent).
A separate CPU readback audit finds all3418 helper roots differ from the stored
leaf nearest-hit t, maximum46.41706848144531m. The point texture and buffer
results still match each other exactly. Do not present that as a reproduced
full trace or diagnose an ordinary-engine root bug from this partial context.
Full-stage source/context qualification is required before the next rendering
optimization; a helper with authentic positions/directions is not the game.

The later history check also found the proposed obvious small-angle atan2
replacement already CLOSED at fa30a4aad (both GPU corpora slower). Do not
implement or repeat it under a new name. Old planar mesh/range/radiance cache
rejections remain in force; this turn does not reopen any of them.

```text
node --test tests/terrain-word-texture.test.mjs tests/terrain-word-texture-fixture.test.mjs
cargo test --offline --manifest-path native/Cargo.toml --bin gpu-texture-fixture
node tools/terrain-word-texture-fixture.mjs verify <preserved-captured-input> docs/evidence/terrain-word-texture-2026-11-02/captured-positive/run-a24189d8-e6bd-420e-8de3-02c41fe7b06e.json
```

Expected final verification exit1/numericPASS/costFAIL; requires the preserved
raw captured corpus matching pinned hashes (tracked at2b0ff587d under
docs/evidence/planet-sector-field-gpu-2026-11-01/captured-input). Generated binary
copies in the four new run directories remain local/ignored, not duplicated
in Git. `AIR_TEXTURE_CONTROL=zero` verifies
the captured-zero report; `AIR_TEXTURE_RAYS=normal` selects the older normal-
offset reports. These switches are diagnostic inputs, not game settings.
