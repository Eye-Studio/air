# Primary Terrain Producer: Cost-Closed

## Decision And Measurement

Do not integrate expanded analytic bounding-quad producer +primary local hint.
Counter-free NVIDIA/ampere,768x432,131072tri,21alternating AB/BA pairs per case:

| Case | Baseline Trace ms | Producer +Trace ms | Producer ms | Positive pairs |
| --- | ---: | ---: | ---: | ---: |
| Ground | 0.524288 | 3.211264 | 2.752512 | 0/21 |
| Sphere + box | 0.458752 | 2.883584 | 2.424832 | 0/21 |

About6x slower. No game/default/release/deploy. Earlier correctness and fewer
local queries did not establish benefit. Do not repeat unchanged warm runs or
retune LOD/coverage to rescue this method. Source/pool correctness can be reused,
but does not justify installation of this producer.

Fixture: tools/terrain-primary-cost-fixture.mjs, actual tracked global DEM,
lat23/lon0,256x256cells,4m spacing,512m halfextent. Camera1.75m clearance; frame
height is datum altitude. Ordinary four G-buffer formats, no counters/atomics/
group3. Runner: tests/helpers/terrain-primary-cost-runner.mjs. Same empty timestamp
bookends both arms; candidate includes ALL producer +Trace. Raw3timestamps per
sample retained; compilation/upload/readback excluded. Six warmups each case;
await completion each submission. Native game remained open, so this is paired
component cost, NOT exclusive whole-game FPS. No security/driver changes.

Baseline p95 equals median; candidate both3.670016ms. Timestamp delta GCD65536ns:
no sub-quantum claims. Admission>=5% median/paired gain,17positivepairs,p95<=1.05x
baseline; analyzer adds4quantum separation. All cost gates fail decisively.
CPU encode0/.2ms coarse timing, not precise speed evidence. Compile11.997/15.301s
uncontrolled cache/order, not cold-start comparison or NVIDIA compilation fix.

## Quality And Reproduction

Whole-image comparison0fail,maxdistance1.525879e-5m,normal6.985449e-7,color0.
Material banks1..3 SHA-exact including roughness/emission/reflectivity/UV. Hit0
hashes differ; object metadata differs between scenarios. With preceding counted
gate this supports activity, not new pixel ownership counters. Pixel banks were
compared in browser; archive retains hashes/wordcounts/maxima/firstfailure, NOT
all raw pixels. No game appearance acceptance. Finalproducer/sourcebytes0,
validationerrors0/consoleerrorqueryempty. One pooled target/uniform and geometry
upload; device destroyed. QA tab returned to prior menu, native/server intact.

docs/evidence/terrain-primary-cost-*-20261105.*: compressed input/report, exact
SHA pins, rederived analysis and14 LF source hashes compared to served package.
Global9MiB packet regenerated from tracked DEM/SHA checked, not duplicated.
tools/save-terrain-primary-cost-evidence.mjs archives existing report without
GPU rerun. Analyzer recomputes raw timestamps; nonfinite/missing metrics, wrong
pairs/source, omitted producer and leaks reject.8focusedPASS; fullNode3733PASS/
24SKIP/0FAIL64.569s with existing Naga validator. No Rust changes/build/native
acceptance. Codex worker fixture/tests +independent review; nonfinite metric
finding fixed/tested. Workerclosed/no paidCursorretry.

OverviewDEM/simple textures are NOT ordinary captured fineGLO30/pointrelief,
movingcharacter/water/native/Metal/VR or fullsceneFPS. Do not infer primary is
always cheap from .5ms. NEXT current production hot-pass evidence +decision
ledger, not this cost-closed bbox method. EarthFPS/NVIDIAstartup remain OPEN.
