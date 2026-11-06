# Rounded Point Sampling

## Construction

This follows the actual coordinate gate in
docs/relief-point-coordinate-observer-2026-11-07.md. The previous continuation
made concrete GPU/evidence progress. This checkpoint adds point-source sampling
and blend bounds; it does NOT complete the whole terrain field or FPS goal.

tools/relief-f32-blend.mjs provides f32Mix and f32Smoothstep. It keeps the real
weight correlated with its complement instead of expanding them independently.
It encloses real multiaffine mix extrema and the monotone smoothstep polynomial,
then adds source-derived directed-rounding/optional-flush operation errors.
The [dated WGSL builtin contract](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy)
is inherited through the normalization division and polynomial. Output is not
artificially clipped to[0,1]; small allowed smoothstep overshoot is retained.
The model covers the stated operation tree/partial contractions, NOT arbitrary
compiler reassociation or the complete shader. Exact-dyadic/rational and
directed/fused synthetic checks remain separate from GPU observations.

tools/relief-point-sample-envelope.mjs consumes the actual owned hierarchy,
frame and rounded coordinate ranges. It queries all required posting neighbors,
handles the final row/column, outside return and mixed inside/outside branches,
then propagates two bilinear mixes and both edge smoothsteps/weight product.
For one cell it uses the four exact postings rather than their unweighted
extrema. Multi-cell support uses the existing bounded source hierarchy. Work
exhaustion retains global source extrema, never silently omits postings.

Independent review found a negative-subnormal counterexample: comparison and
floor inputs may independently flush to zero, so a tiny negative coordinate is
not sufficient for outside-only zero. This domain now stays unresolved, with
an explicit regression. Positive subnormal fractions include their flush choices.
The source bound never grants world mapping, field or ray-rejection approval.

## CPU Replay

tools/probe-relief-point-sample-envelope.mjs replays the prior pinned coordinate
report and full captured field. The retained v3 packet has only an actor point
source, not the later v4 actor/camera pair. No camera-source coverage is claimed.

| Source Support | Points | Whole Leaf Intervals |
| --- | ---: | ---: |
| Total rows retained | 5334 | 1136 |
| Supported operation trees | 5334 | 1116 |
| Unresolved | 0 | 20 |
| Definitely outside source | 191 | 48 |
| Global budget fallbacks | 0 | 0 |
| Maximum height interval width | 7.34765625m | 358.1034240722656m |

The whole-leaf unresolved count includes15previous angular cases plus5additional
negative-subnormal branch/floor domains. These are NOT clear leaves. Wide height
intervals include source variation and branch uncertainty, not merely arithmetic
error. Source work counts are CPU diagnostic observations, not GPU cost/speedup.

## Actual GPU Gate

The existing observer has optional {coordinates:true,samples:true} mode. It
adds vec4(pointHeightSample(actorFrame,coordinate),0,0) after the earlier two
vec4records, for48B output. Default16B and coordinate32B modes remain unchanged.
All23canonical functions remain byte-identical; no runtime mathematics changes.
-ObserverSamples requires -ObserverCoordinates and the existing standalone
observer/query gates; this is not a new production pass or setting.

One hidden owned child22756 ran and exited0 in19.305s on RTX3060Ti/Dawn0.6.2
D3D12, without GPU/wrapper/cleanup errors. No clock, security or counter setting
changed. The initial run used conservative corner-extrema bounds. After the
single-cell refinement, CPU-only reanalysis of the SAME raw GPU bytes found:

| Observation | Original | Changed Origin-Y(+16m) |
| --- | ---: | ---: |
| Actual sampled points | 5334 | 5334 |
| Supported / unresolved | 5334 / 0 | 5334 / 0 |
| Height escapes / weight escapes | 0 / 0 | 0 / 0 |
| Height-envelope maximum width at observed coordinates | 0.000457763671875m | 0.00042724609375m |
| Weight-envelope maximum width | 0.00000286102294921875 | 0.00000286102294921875 |
| Earlier32B prefix records changed | 0 | 0 |

5143sampled heights and4blend weights change with the input. All5334fields and
coordinates change as previously checked. Every sample has finite lanes and
zero coordinate/sample padding. Four tail records stay poisoned; the omitted
dispatch preserves the entire poison buffer. Prior field support has0violations
and0unsafe among610selected clear samples. These are finite selected checks,
not a universal certificate. Refinement replay is not a second GPU execution.
The narrow height widths above use already-observed coordinates, not the wider
projected boxes in the CPU table. They cannot be used as whole-ray errors.

## Evidence And Limits

docs/evidence/relief-point-sample-envelope-20261107 retains seven raw artifacts,
gpu-report.json, guard.json, cpu-report.json.gz and reanalysis.json. The original
GPU report is preserved unchanged, including its older conservative sample
width6.028594970703125m. New refined summaries live separately in reanalysis.
tools/replay-relief-point-sample-observer.mjs reproduces them without a GPU.
Stage SHAfc334a156dffd9119d05b1abe54a5279ee34a84b5dbc72a24edc78eea8b9e7cb.
CPU report raw7916211B/SHA
d5397659f4cac8492d56520e9c0e22f7ba0a9ff816582ed6c4282dea886b12be.
Source pins use LF-normalized UTF-8. Historical reports/pins were not changed.

Reproduce CPU support and refined observation checks with:

```text
node tools/probe-relief-point-sample-envelope.mjs FRESH_CPU.json
node tools/replay-relief-point-sample-observer.mjs FRESH_REANALYSIS.json
```

GPU reproduction adds -ObserverSamples to the previous pinned standalone
coordinate-observer command. Pipeline creation128.572ms is context, not a
benchmark or FPS result. No visual/browser/native/Metal/full-frame acceptance,
production deployment or full-goal completion. The next required layer is
rounded coarse/fine geographic source support and final field composition,
retaining correlated radial altitude and explicit unresolved fallbacks before
any amortized GPU hierarchy and ALL-pass cost/image/root acceptance.

Verification:105focused regression tests pass/0skip, plus7retained evidence
tests pass/0skip; both logs retained. Exact artifact/source pins, posting/frame
reconstruction, complete row accounting, old prefix identity, sample padding,
tails and rehashed semantic mutants are checked. Earlier34historical specular
audit-pin failures were not rerun or silently refreshed. Ordinary pass assembly
succeeds; it is not runtime GPU acceptance. The actual optional48B pipeline was
separately compiled/executed above. A reused Codex specialist authored blend
bounds/tests, found the FTZ counterexample, and independently checked retained
evidence; coordinator handled source support, integration, GPU execution and
refined replay. Cursor's paid-executor breaker was not retried.
