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
Warm-frame timestamps, HDR/depth comparisons and actual first-root agreement
are not established by the retained measured cohorts. No activation/deployment.

## Next Gate

Preserve the completed raw run, independently replay timing/image evidence and
investigate horizon differences with explicit primary depth/coverage evidence.
Do not repeat the unchanged performance trial or relax finite source/view
limits. Moving-camera streaming, ordinary browser/native cost and multi-minute
NVIDIA startup remain open. Implementation: `tools/rocket-rhi-frame-gpu.mjs`,
`tools/helpers/conforming-terrain-rhi-seed.mjs`; six wiring tests cover mode
isolation and actual encoded-frame guards, not runtime image acceptance.
