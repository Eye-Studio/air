# Scene content comparison CPU cost

The optional scene-content identity remains disabled by default. Replaced
Uint8Array.every callbacks with exact Uint32 comparisons and a byte tail;
unaligned inputs use a byte loop. This preserves signed-zero and NaN bits.
Upload behavior, invalidation ordering and retained-copy budget are unchanged.

Reproduce with `node tools/scene-content-compare-cost.mjs <fresh-output-dir>`.
The tool saves the measured source and result. Local before/after directories:
`.air-agents/content-compare-before-20261114` and
`.air-agents/content-compare-after-20261114`.

Twelve samples after three warmups, median milliseconds:

| BVH triangles | Before | After |
| --- | ---: | ---: |
| 0 | 0.0222 | 0.0150 |
| 4096 | 2.9022 | 0.1267 |
| 100000 | 69.7011 | 2.3270 |

These are Node VM setScene measurements with a no-op GPU queue, not browser
frame times, upload costs or production FPS. A 2.3ms scan is still material;
do not enable globally without measuring the complete real frame benefit.
Twenty-two identity/history/epoch/empty-upload/comparison tests pass. The actual
private comparison helper is tested across lengths 0..65, all pairs of byte
offsets 0..3, and a single-bit mutation at every position. Separate controls
cover distinct NaN payloads, signed zero and infinity. Full game mutation,
asset/depth ownership and moving-camera acceleration remain unqualified.
