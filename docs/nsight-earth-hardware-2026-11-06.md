# Actual NVIDIA Counters For Retained Earth

## Scope And Launch Recovery

Two actual Nsight Graphics2026.3.1 GPU Trace reports were generated on the
RTX3060Ti, replaying ORIGINAL historical frame217. This is not the current
browser game, Mac performance or whole-frame FPS. No production renderer or
shader was changed. Hardware counter collection now demonstrably works; this
does not prove who changed the system permission or its current restriction.
The coordinator changed NO counter/security/driver/power setting; user was
asked to restore the prior restriction if they opened access manually.

Initial launch failed before our application: Qt interpreted the advertised
`--platform 'Windows (x86_64)'` as QPA plugin name `windows (x86_64)`, while only
`windows` exists. Actual `QT_DEBUG_PLUGINS=1` log records this. Omitting the
optional platform flag fixed this installed CLI. This was NOT a broken GPU
shader or proof that Qt needed reinstalling. A missing output directory also
rejected before launch; creating the explicit QA directory fixed that input.

The first launched replay then exceeded the host's generic connection timeout
while pipelines compiled. Its owned orphan was stopped. The next launch used
`--no-timeout` for host connection, retained60s trace timeout and an observed
bounded1.5s/six-submit capture. It connected and exported successfully. No
unchanged permission-denied retry or browser workaround occurred. Early Qt
error processes were closed; no owned ngfx/replay process remains.

Official command/diagnostic references:
[NVIDIA GPU Trace CLI](https://docs.nvidia.com/nsight-graphics/UserGuide/gpu-trace-overview.html),
[launch defaults](https://docs.nvidia.com/nsight-graphics/UserGuide/launch-application-overview.html),
[Qt plugin diagnostics](https://doc.qt.io/qt-6/deployment-plugins.html).
Local installed `ngfx --help-all` is authoritative for this version's flags.

## Method And Results

Both traces use start-after-submits4, limit-to-submits6, max-duration1500ms,
Throughput Metrics/Ampere GA10x, screenshotOFF, clocksUNALTERED and debug-layer
overrideOFF. HES unsupported on Ampere is an advisory, not counter failure.
Replay requests20draws/16reheats. Nsight intentionally terminates its child after
export: baseline retained11checked draws, markers12, NOT all20. All reported
outputs share native SHA6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39,
0nonfinite and the same460browser-word differences/max0.087890625. A successful
profiler export does NOT override that unresolved strict image failure.

The first report has51root regime records. Added an explicit diagnostic-only
`profile-markers` CLI mode to `native/src/bin/specular-replay.rs`: balanced GPU
debug groups around each stage inside the ORIGINAL grouped pass, including
reheats. No new pass, timestamp query, barrier, shader, math, binding or schedule.
Default remainsOFF. Second report has3111records:51parents +612for EACH of five
stage labels (51*12tiles). Parent/child counters must NOT be summed together.

| Stage | Mean Child Marker ms Per Parent | Share Of Child Marker Time |
| --- | ---: | ---: |
| Prepare | 1.066 | 5.56% |
| Expand | 8.019 | 41.86% |
| Lighting | 0.135 | 0.71% |
| Solar Lighting | 9.601 | 50.12% |
| Compose | 0.336 | 1.75% |

This sums each stage's612raw event durations and divides by51parent ranges.
Event and regime record counts/ordered leaf names match; only this one-parent,
one-child-depth recording is paired. It is instrumented attribution, not a
portable timing benchmark. `FRAME.xls`1470.58 is the profiler collection interval,
NOT a game frame time. Reheats/repeated tiles are not independent scene samples.

Baseline parent ranges: SM throughput3.65..3.92%peak, DRAM4.52..5.37%, active CS
warps4.90..5.72%peak; active threads per executed instruction about7.316/32
(22.86%). Marker parent records agree approximately. The longest Expand marker
has15.18%active threads,2.07%active CS warps and1.42%DRAM throughput; longest Solar
markers show about20..25%active threads,0.19..1.78%CS warps and2.57..2.61%DRAM.
These observations motivate latency/divergent-tail investigation, NOT a proven
register-spill, stall category or bandwidth diagnosis. Counter values can also
include concurrent GPU activity; unrelated draw counts exist. The marker trace
reports merged periodic samples. Do not treat fine marker counters as exact
isolated per-shader utilization, or derive global utilization from their means.

## Reuse And Verification

`tools/analyze-nsight-regimes.mjs` parses actual UTF8 TSV exports despite `.xls`
suffix. It bounds16MiB/100000rows, checks headers/column counts/finite selected
values, preserves full labels and explicit missing/unavailable metrics. Its
means are UNWEIGHTED, not elapsed-cycle aggregates or event-time joins.
11focused testsPASS. Native replay19testsPASS; buildPASS3.17s; all-target check
PASS14.21s with existing warnings. No full Node/web build: QA-only changes.

Separate uninstrumented same-EXE OFF/ON two-draw smokes retain all output hashes
and original460mismatches/exit1, not accepted browser parity or marker cost gate.
Final executable SHA61e3ec9d77253cd6e12bfd6d970fbb760537210214f85161f3826b0675ed897c.
One reused Codex worker implemented/parser-tested and independently reviewed
marker balancing/default behavior; no actionable findings. No Cursor retry.

Evidence: `docs/evidence/nsight-retained217-20261106/`: raw regime/event TSVs
compressed losslessly, strict summaries, marker attribution and diagnostic logs.
Large proprietary trace containers stay local under `.air-agents/`; computer/
user identifiers from REPRO_INFO are not committed. Decompress a TSV to a
temporary file, then run `node tools/analyze-nsight-regimes.mjs FILE.tsv`.

NEXT target actual Expand/Solar divergence/long tails or obtain specific stall/
register evidence before an algorithm change. No unchanged domain/baseload/
cooperative-sky rescue. The separate inner-sphere bool shortcut is NOT yet safe:
explicit terrain footprint masking can remove radial roots, and physical shell
penetration does not prove the bounded canonical marcher succeeds. No shortcut
or wavefront/queue algorithm was implemented or declared faster here. Full
performance/geography/water/platform goal remains ACTIVE. Public staysd9d393548.
