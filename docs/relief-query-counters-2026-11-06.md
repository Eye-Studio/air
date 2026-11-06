# Per-Ray Relief Work: Outward Misses

## Executed Instrumentation

tools/relief-query-counters.mjs instruments the canonical bodyQuery stage only.
Four per-invocation u32 counters record root calls, root-loop iterations,
parent-ERP row visits and actor-point row visits. Integer increments are inserted
at the original function/loop boundaries; all float math, calls, returns, packet
bytes, budgets and header guards remain intact. Tests reverse the exact edits
and recover the entire original source. Two complete source SHA pins distinguish
the retained stage from the live generated fixture; unsupported variants reject.

Stats are written after the root result to diagnostic group3/binding4, one vec4u
per query. The entry retains the original input/result tail guard and adds a
stats-bound guard. The runner manually binds this extra diagnostic resource,
waits for submitted work and readback before disposal; it does not publish an
ordinary batch-owner completion/dependency contract. Four extra poison records
test the dispatch tail. No production shader, resource owner or frame graph changes.

One bounded Dawn0.6.2/D3D12 RTX3060Ti run completed exit0 in5.924s with no GPU or
cleanup errors. All11463results match the uninstrumented root bytes,5719positive,
0nonfinite. Zero directions yield exact -1 and counters[11463,0,0,0]; omitted
dispatch leaves both root and stats poison untouched. Eight raw artifacts are
retained with pins and independent semantic-mutant checks.

No timestamps were requested, no warmup/timing sweep was performed, and no sky
color/full-frame acceptance is inferred. Pipeline creation was observed at
1568.483ms original/2325.612ms counted; this is not a cold-cache or FPS benchmark.

## Actual Query Distribution

| Cohort | Rays | Root Steps | Median | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| All selected Prepare rays | 11463 | 196625 | 10 | 58 | 995 |
| Positive hits | 5719 | 17884 | 2 | 6 | 229 |
| Misses | 5744 | 178741 | 16 | 102 | 995 |

Misses account for90.90%of these steps, NOT90.90%of GPU time. This cohort did not
reach the1024step limit, which says nothing about other Solar/volume-ray cohorts.
ERP row visits total52508; actor-point rows326496. All selected hits use0ERP
rows,94412point rows; misses use52508ERP/232084point rows. A row visit is an
actual source-level loop visit, not a machine load, byte count or elapsed time.

Contiguous hypothetical32/64-lane group arithmetic yields11.66%/8.27% utilization
of step slots: sum of per-ray steps divided by width times sum of group maxima.
Partial groups include the full width; zero denominator is null. This is NOT
measured occupancy, hardware divergence, a predicted speedup or a guarantee that
repacking rays helps. Previous compact/coherent packing candidates remain closed.

## Geometry And Clearance Probe

Retained uniform group0:0 is496B,
SHA7285741b890d249a56d545edfeea3e989a88b35b415c719361d660582ca0fc53.
Actual ABI: camera words4..6, body center56..58, height59, radius89. Camera is
render-relative zero, height370m, radius6371000m. Descriptive f64 radial cosines
use normalize(camera-bodyCenter), not a WGSL precision or geometric certificate.

Only4misses point inward (3431steps);5740point outward (175310steps). The longest
four traces are misses at query indices3228/2077/8636/5107, requiring995/961/800/
675steps. The first radial cosine is approximately-0.00027618. However most work
is not confined to an extremely thin horizon band:

| Absolute Radial Cosine Band | Rays | All Steps | Miss Steps |
| --- | ---: | ---: | ---: |
| <0.001 | 17 | 7434 | 7042 |
| [0.001,0.01) | 105 | 18679 | 17754 |
| [0.01,0.1) | 1046 | 60381 | 57400 |
| >=0.1 | 10295 | 110131 | 96545 |

An actual CPU numerical-model probe queried the eight highest-step OUTWARD
misses using capturedWorldHeightSupport(original217). For each ray, it derived
the positive exit from radius R+6258.6552734375 using the captured frame and
stable outward quadratic, then querySegment([0,exit],{maxWork:8192}). Exit ranges
are250217..270729m. Every full-segment field interval straddles zero:8unresolved,
0numerical exclusions, and every canRejectRay=false. Receipt:
outward-support-probe.json. This is not portable F32/trig/frame certification,
GPU rejection or evidence that every shorter subdivision also fails.

## Next Gate

The next required proof is composed-source clearance over successive adjoining
segments, including actor/fine/ERP support and blend transitions, up to the
global-max shell exit. Radial lower bound must exceed the full composed ceiling
plus canonical tolerance and rounded-math error; outward direction alone is not
sufficient. The current support model explicitly cannot reject rays.

Do NOT repeat the local4x4 empty-ceiling family: it already failed cost and
rounded containment (docs/relief-empty-domain-2026-11-06.md). Do not assume signed
derivatives, endpoint signs or a larger margin prove whole-path clearance. No
source resolution, step budget, scattering sample or physical behavior is cut.
Full goal remains ACTIVE; this is a diagnosis, not an FPS fix or deployment.

Reproduce GPU data with native/tools/profile-dawn-sky.ps1 -Standalone
-ReliefQueryCounters -RootQueries <pinned queries.bin>, plus existing capture,
original, Solar input, isolated Dawn module and fresh output arguments. All
other relief modes/backend labels/fusion combinations reject. Run node --test
tests/relief-query-counters.test.mjs tests/relief-query-counters-readback.test.mjs
tests/relief-query-geometry.test.mjs for portable source/raw-data/geometry checks.
45focused/357expanded CPU tests pass,0fail/0skip; tests.log.gz is retained.
Ordinary pass assembly succeeds, not an app build or image/FPS gate. One Codex
worker implemented counters/analyzer, independently verified readbacks and
audited previously closed clearance experiments. No paid Cursor retry.
Retained evidence is under
docs/evidence/relief-query-counters-20261106. No browser, counter, driver, clock,
TDR or security settings changed. Owned child14588 is terminal.
