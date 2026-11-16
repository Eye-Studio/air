# Restored conforming terrain in full RHI

Status: completed isolated GPU comparison; NOT ordinary runtime admission.
The full platform/performance goal remains open. This replaces neither the
reported browser3FPS investigation nor the NVIDIA startup requirement.

## Execution

One owned process completed exit0 in296434.502ms, below the unchanged480s
deadline. No deadline expiry, stderr output, report errors or diagnostics.
Core and base reflections were ready; glossy and indirect were idle. This is
the selected Rocket512x320 render /1024x640 presentation with real assets,
canonical atmosphere and secondary queries, not every optional quality mode.

The explicit QA flag restores the4666-triangle mesh without new preparation,
census or solves. Actual current packet/view/origin/stream identity and the
encoded source mask passed. Anchor remains preparation-relative. Both modes
share the same RHI, with ABBAAB `[false,true,true,false,false,true]`,8 warm and
16 measured frames per cohort. The ordinary frontend is unchanged.

## Raw Timing Results

Nearest-rank median/P95 GPU milliseconds, chronological order:

| Cohort | Mode | Median | P95 |
| --- | --- | --- | --- |
| 0 | canonical |10.092544|10.158080|
| 1 | seeded |8.192000|8.257536|
| 2 | seeded |8.126464|8.192000|
| 3 | canonical |8.847360|8.912896|
| 4 | canonical |8.781824|8.912896|
| 5 | seeded |8.060928|8.126464|

Pooled48-sample medians:8.847360 ->8.126464ms (about8.15% reduction);
P95:10.158080 ->8.192000ms. Do not average cohort medians or omit cohort0.
Chronological drift is visible; clocks were not controlled. This is not an
ordinary browser FPS measurement. CPU submission is higher in candidate
cohorts; GPU savings alone do not establish total CPU or presentation savings.
Pooled submit medians:1.0084 ->1.3745ms; fenced medians:10.1164 ->9.7100ms.
Fenced time includes waiting/yielding, not browser presentation. Measured
buffer writes rise7/6656B ->9/7296B per frame; no new buffers, textures or
texture uploads were recorded in measured frames.

## Image Evidence And Limits

All three canonical RGBA8 images have the same hash, and all three candidate
images have a different identical hash. First adjacent comparison changes
4521/655360 pixels (about0.69%): maximum RGB delta90/255, MAE0.0520752,
RMSE1.3825333. Most changed pixels and the largest deltas are near the horizon.
Coordinator visually inspected both complete PNGs. These are LDR images, not
HDR or depth buffers; no quality tolerance was invented to accept differences.

Canonical hash:820763dfaeffb2725def4c02e70ffaeb34ddf90756c8d07b87d1d1506b2ac979.
Candidate hash:e8242a8bf344cd608e907738923fee80d1c498f9c36e6380fb7d45b2aa8a2939.

The harness does not save a seed-hit mask or covered/fallback counts. Host
allocation/upload counters cannot substitute for coverage or scalar-query
work. The old small-tile98.6% fallback result must not be transferred here.
The final progress receipt also retains48 warm GPU samples and one initial
frame, independently cross-checked against measured cohort slices. Raw timestamp
ticks, HDR/depth comparisons and actual first-root agreement are not available.
No activation/deployment.

## Next Gate

Versioned raw archive: `docs/evidence/conforming-full-rhi-20261116.zip`,
41files/11605672bytes, SHA-256
`d1ae32461dec18401bcdfd734d49f00ec30364599dd2e7e5dc5cef9468e4346a`.
`tools/pack-conforming-full-rhi-evidence.mjs` bounds archive expansion, pins
per-file hashes and independently replays actual source/view identity, raw
timing slices, warm samples, host counters, PNG/RGBA equality and differences.
It checks terminal owner, released device lease and drained build cache.
Six tests include corrupted raw data and a false summary with coherent archive
hashes. Analysis performs no GPU execution, source queries or mesh restoration.

Preserve the completed raw run, independently replay timing/image evidence and
investigate horizon differences with explicit primary depth/coverage evidence.
Do not repeat the unchanged performance trial or relax finite source/view
limits. Moving-camera streaming, ordinary browser/native cost and multi-minute
NVIDIA startup remain open. Implementation: `tools/rocket-rhi-frame-gpu.mjs`,
`tools/helpers/conforming-terrain-rhi-seed.mjs`; six wiring tests cover mode
isolation and actual encoded-frame guards, not runtime image acceptance.

### Diagnostic Route Located In Current Sources

Use existing `primaryHitDiagnostics` and `getPrimaryHitSnapshot()` in
`rhi/webgpu.js`, backed by `rhi/webgpu-primary-readback.js` and
`rhi/webgpu-frame-targets.js`. The latter already grants COPY_SRC only when
explicitly requested. `EnginePrimaryHitStats.analyze` receives hit0 distance
in channel w, hit0 normal in xyz, and hit2 half-float flags; the public snapshot
returns summaries, not the full raw arrays. A QA-only observer must clone the
borrowed mapped bytes synchronously before unmapping if raw comparisons are
required. Never retain mapped aliases or reinterpret summary counts as depths.

Seed coverage additionally needs explicit hit/material readback: the seed
owner currently allocates these textures with TEXTURE_BINDING|RENDER_ATTACHMENT
only, with no COPY_SRC. A separately gated diagnostic observer can request copy
usage and retain the owned texture handles; do not change normal runtime usage
or expose borrowed callback views after their frame. Validate the actual
material tag and `rasterSeedValid` predicates, not only positive depth. Preserve
the source-frame/viewport guard and canonical object occlusion semantics.

This is source inspection, not an executed depth/coverage diagnostic. The next
run should capture a bounded canonical/candidate pair with raw depth, normal,
flags and seed inputs, not repeat ABBAAB performance cohorts. Diagnostic copy
costs must never be represented as ordinary performance.

The isolated `tools/helpers/conforming-primary-depth-capture.mjs` observer is
implemented with five CPU tests: unarmed pass-through, ordered two-role capture,
foreign-realm/subview copies surviving detachment, exact padded sizes, shared
buffer refusal and ownership/lifecycle checks. It copies before unmapping and
preserves the original analyzer input/result. This helper is not yet a completed
GPU depth capture. Seed validation must capture albedo/emission as well as
hit/material; those channels participate in `rasterSeedValid`.
If the GPU snapshot request rejects before the analyzer is called, await its
settlement, abort the observer and then close it. Abort disarms the request and
permanently refuses further captures; cleanup restores the original analyzer
without replacing the original GPU error with an armed-observer error.

Depth-only wiring now exists under `AIR_CONFORMING_TERRAIN_DEPTH=1`, requiring
the conforming/camera-residency flags. It returns before the performance cohort
loop. The seed observer adds COPY_SRC only to the three exact seed texture
labels after checking format, extent and original usage; unrelated descriptors
pass through. Its five tests cover owned byte copies, strict descriptors,
all-settled mapping failures and cleanup without destroying borrowed textures.
Together with five primary observer and nine wiring tests,19 checks passed.
Actual diagnostic execution and offline interpretation remain separate gates.
