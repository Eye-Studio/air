# Point-Pair V4 Cost Rejection

Source: clean build `74ee4b2e1ee72f9cecbdbdedc605658defa5bd28`.
Existing HTTPS QA tab, fixed planet-shadows clock, latitude23/longitude0.075,
height1000m, overhead Sun, pixelScale2/upscaler enabled. Both runs actually
committed v4 with camera-point active, fine2332816/point2695220, 240 real frames
and 120 GPU timestamps. Candidate forced point-pair; control full source.

| Source | Median GPU ms | P95 GPU ms |
| --- | --- | --- |
| Point-pair | 16.449536 | 17.6357376 |
| Full | 15.466496 | 16.121856 |

Candidate is 6.356% slower at median and 9.390% at P95, violating predeclared
2%/5% bounds. EARLY REJECT: reverse deliberately not run, not complete C/R/C.
All1974357 compared JPEG ROI RGB components identical. This is display equality,
not HDR/temporal/native validation or foreground FPS. No source errors observed.
Raw two-run captures/clocks and explicit partial analysis:
`docs/evidence/point-pair-v4-2026-10-31/`.

## Adaptive Cache Gate

Separately, one ordinary renderer owner switched single-point-v3 -> pair-v4 ->
single-point-v3 -> pair-v4. First pair preparation/publication took212478.2ms;
cached returns took125.5ms and340ms. The76 compiler log messages remained
byte-identical after first pair. No extra compiler work/errors/generated frames
on returns. Menu retired the owner (see retired.json). Receipts:
`docs/evidence/relief-adaptive-live-2026-10-31/`.

Cache reuse passes; startup and cost do not. Ordinary/public full source stays
unchanged. Adaptive/pair remain explicit loopback diagnostics only. Do not rerun
these unchanged gates or present cache transitions as a performance acceptance.

## Next Work

Promote only existing progressive core startup policy for ordinary Earth after
exact-artifact image/console/publication/menu acceptance. It does not modify
terrain, lighting, Glass, reflection math or promise final-ready/FPS improvement.
The complete platform/game goal remains open.
