# Full Direct Shadow Graph: Performance Gate Rejected

Later control: `direct-shadow-dispatch-2026-11-10.md` found heavy concurrent
Chrome GPU load and unstable timestamps. Preserve this run's raw observations,
but do not interpret the3x delta below as an isolated intrinsic architectural
regression. Promotion remains rejected pending an adequately controlled run.

## Result

The optional query graph is numerically correct for this complete Earth Direct
fixture but is NOT approved for default activation or deployment. Its sampled
soft-headlamp mode regresses GPU cost by over 3x. The user's NVIDIA 33% startup
problem remains open. Published/local sunrise runtime remains b522636f7.

## Actual Execution

`tools/direct-shadow-frame-gpu.mjs` uses current file-host Earth scene creation,
ETOPO relief and primary ray tracing, not uploaded synthetic G-buffer values.
320x192 covers two unequal 256/64-wide tiles. The actual browser tiled owner
executes all prepare/query/local/solar-visibility/solar-color/compose stages.
Nine unique candidate pipelines, ten repeated dispatches per tile, headlamp
capability only. No line-emitter, cloud, water, actor, optics or presentation
acceptance. Material texture is an explicit placeholder.

Adapter: NVIDIA RTX 3060 Ti, Dawn 0.6.2 D3D12, driver 32.0.16.2114. No compiler,
driver-cache, security or GPU-counter configuration changed. No new browser tab.
One bounded direct child at a time, final owner PID20296 exited0 in235.55s.
GPU occupancy from other applications was not isolated; these are interleaved
controlled-pass measurements, not ordinary game FPS or a cold-cache ratio.

The real primary contains20223 floor,33797 house,7412 other and8sky pixels;
16independent CPU house intersections match.32timed outputs match EVERY RGBA16
word between graphs and samples. Output/scratch are poisoned each sample;
scratch diagnostics add COPY_SRC/COPY_DST usages only for QA. Final-tile emitter,
zero-error and consumed-readiness checks pass. First-tile scratch is overwritten
normally; its final output is compared, not claimed as a retained scratch read.
Headlamp on/off changes183821RGB words, so local lighting is not vacuous.

## Measured Cost

One warm-up plus four samples per graph/mode, alternating execution order.
Timestamps enclose the actual grouped owner pass, including all producers and
solar stages; diagnostic poison/copies are outside those timestamps.

| Headlamp mode | Canonical median ms | Query median ms | Budget |
| --- | ---: | ---: | --- |
| Point (0) | 4.260 | 1.442 | Pass |
| Sampled soft (2) | 4.751 | 15.041 | FAIL |
| Analytic (3) | 1.147 | 1.573 | FAIL |
| Off | 3.473 | 1.507 | Pass |

Predeclared helper policy: candidate median <= canonical median*1.10+0.15ms.
CPU encode/submit values and all raw GPU timestamp pairs are retained. No zero
or nonfinite timing is admitted. These four-sample medians are not an isolated
hardware throughput guarantee; the regression is sufficient to reject promotion.

Observed sequential pipeline compilation: canonical122.46s, candidate93.11s,
excluding shared primary14.59s. Not a controlled cold-cache speedup. Candidate
local-color pipeline30ms and body query6.84s, but prepare54.71s,
solar-visibility22.70s and solar-color8.55s remain major startup costs. Therefore
splitting local shadows alone cannot meet the requested fast loading.

## Evidence And Checks

`docs/evidence/direct-shadow-frame-20261110/qualification.zip`:12512765bytes,
SHA2562fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810.
Contains executed tool/owner/builder sources, actual WGSL, packets, inputs,
primary witnesses, per-sample outputs/raw timestamps, compiler records and owner
receipt. `tools/pack-direct-shadow-frame-evidence.mjs` authenticates source/data
pins and reconstructs every GPU duration and output comparison before packing.
`tests/direct-shadow-frame-{timing,evidence}.test.mjs`:4PASS, including altered
timestamp-claim rejection. No full-suite rerun: only QA tools/tests added;
the preceding host implementation's6230PASS/38skip remains a separate result.

Earlier probes are rejected, not relabeled: initial fixture used a wrong layout
key; v2 omitted controller defaults and was stopped by exact owned PID; v3 hit
its240s deadline during candidate solar compilation and had an invalid QA upload
usage discovered by review; v4 completed with no GPU errors/equal outputs but
failed the local-light witness because the beam retained its default direction.
Final v5 fixes beam direction, upload usage and persists records/raw timestamps
per sample. Failed/rejected local folders are retained, not production receipts.
Independent Codex reviewer Dewey identified the poison-usage and witness gaps;
closed after review. Cursor breaker remained closed, no paid retry.

## Next Action

Keep default activation OFF. Profile the sampled body-query phase versus scratch
traffic with stage timestamps on this same complete owner, then change its query
dispatch/data organization rather than hiding the failure behind lower quality.
Separately remove compiler-heavy coupling in the sky producer and solar stages;
their current full canonical closures still dominate loading. Preserve the
small-body fallback and canonical math unless a narrower runtime capability is
explicitly validated. Do not repeat an unchanged cold microprobe or present the
point-mode saving as all-mode/game acceptance. Full line-emitter graph and an
ordinary browser/native scene are additional gates before publication.
