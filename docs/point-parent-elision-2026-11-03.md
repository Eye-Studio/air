# Exact-Weight-One Point Parent Elision

## Material Delta

Tools-only candidate, not installed in the normal renderer or public runtime.
Current fused single-v3 fields still sample the planetary parent BEFORE the
point sample, even when the latter's actual f32 weight equals1.0. This transform
reads that same point sample first; at EXACT1.0 it returns radial altitude minus
point height. Otherwise it retains the original parent and mix arithmetic.
No epsilon, assumed geographic core, history/cache, lower LOD, root/budget/
normal/step/tolerance change, new render pass or scene binding.

This is not the published repeated-projection fusion: it removes an unused
parent evaluation, including its latitude/longitude and height sampling. It is
not a closed sky/SSR/rough/local-BVH/minmax variant. Valid qualified sources
contain finite parent/point samples. Corrupt/nonfinite-source equivalence is
not promised, nor is exact weight1 a new first-root/domain proof.

tools/candidates/point-parent-elision.mjs::elideOpaquePointParent requires both
canonical fused/single-v3 markers and whole-function pins for globalReliefField
and pointFusionField. Unknown fields/ranges, duplicates and repeated transforms
reject. It changes only present target functions; all other bytes stay exact.
The pure source transform has no browser/platform/GPU dependency.

## Real GPU Gate

tools/point-parent-elision-source.mjs builds canonical specialized/fused relief
and namespaced candidate functions. Root/helper algorithms remain identical.
Private per-thread parent counters are diagnostic only, not cost measurements.
RHI global-relief upload/frame owner and actual verified Copernicus/ETOPO data
are used by tests/point-parent-elision-gpu.mjs. Output starts with independent
NaN poison; 48B records retain root/field bits, parent counts, actual f32 point
weight and per-record marker/index. Zero/fractional/one coverage is mandatory.

Actual Chrome3/same tab, final v2 GPU result PASS/errors[]:

| Site | Rays | Hits / Misses | Parent Evaluations Original / Candidate | Saved |
| --- | ---: | ---: | ---: | ---: |
| Moscow | 357 | 296 / 61 | 9892 / 6585 | 3307 |
| Alps | 357 | 301 / 56 | 8343 / 4433 | 3910 |

All714 root and direct-field result words equal. Per site267 exact-one
elisions,40 fractional weights and50 zero weights with unchanged fallback.
Stratification includes near-surface/orbit heights, grazing/away rays and all
footprint edges. Source SHA identities and final image/report retained under
docs/evidence/point-parent-elision-2026-11-03.
These rays are not ordinary query frequency, full transport, image, compile
time or FPS acceptance.7217 saved parent evaluations are NOT saved milliseconds.

Independent Codex review found that the initial validator's fallback count
conflated fractional and zero weights. Initial report is retained separately;
v2 reads actual weights and requires both categories, plus completion markers.
Reviewer also supplied actual generated-source invariance/negative tests.
Final14 focused tests/Naga PASS (including six affected actual Specular modules).
Final full suite2979total/2951PASS28skip0fail36.132s, Naga enabled and established
public NASA-pack probe skip. Log: ROOT outputs/point-parent-elision-final-tests-20261103.log.
No complete web data build/native gameplay or performance claim.

Reproduce with existing assets and an EMPTY existing-server subdirectory:

```text
node tools/stage-relief-stagnation-real.mjs ABS_TARGET ABS_ASSETS point-parent-elision
```

Default staging profile remains the old stagnation gate; no old GPU run repeated.

## Full-Transport Gate

tools/prepare-point-parent-frame.mjs reuses the existing reviewed seven-field
owner from research codex/point-sample-fusion-20261102 / tree1989e9a73, rather
than implementing another world comparison. It bundles that host with the
explicit NEW transform, captures actual pipeline sources and preserves original
layouts/dispatch. It preinstalls the existing target tap before RHI creation.
Original source-only app09c744067e and borrowed char/style provenance remain
unchanged; hashes of the harness closure are retained in staged provenance.
No public/default/source-policy change or asset cook/new server/native window.

Private route (same existing Chrome tab):

```text
/tests/point-parent-frame-20261103/?scene=earth&qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuBurst=1&gpuBurstStart=manual&reliefSourceCohorts=1&reliefPointPair=adaptive&aerialAuto=1&pointFusion=1#point-fusion-all
```

The historical QA labels/status keys still say pointFusion; the supplied
transform is parent elision. Require nonempty original/candidate SHA attestations,
not a URL or button label. Executed quality/cost results follow below; normal
source integration, ordinary/native/public delivery remain OPEN.

Initial host failed before installing interceptors: serialized classic script
contained import.meta. Scene retired via its real menu; host now uses location
for its relative dynamic import. First errors retained, not a shader failure.
An earlier esbuild empty-glob warning was fixed before first UI launch using a
runtime URL import. Neither failed host is accepted comparison evidence.

Predeclared gates: original/original control and candidate seven-field exact
HDR/G-buffer/atmosphere/direct equality, finite/nonzero data, omitted-producer
control detects missing work, then changed FOV and restore. Comparison/poison/
readback frames excluded from timings. Fixed-scene original/candidate/original
240 submissions each, final120 GPU samples; >=2% lower median versus BOTH
controls and no more than5% p95 regression. Retain source identities, mode
counts, unchanged settings and errors. Do not waive a failed gate or deploy
from component counts. Ordinary moving-view/native/public acceptance is separate.

## Executed Full-Transport Quality

Corrected QA host prepared15 original/candidate source attestations against
the actual active world plan trace/direct/glass/specular/atmosphere/output.
Original/original control and original/parent-elision candidate each compare
ALL seven fields exactly: zero differences/invalid values, HDR1258650nonzero
RGB channels. Real UI FOV70->150 gives another exact seven-field candidate
comparison with HDR1313193nonzero channels. The omitted-world control detects
12333776invalid/different words, pass=false/detected=true, then restores the
original world. These are not error-tolerance or screenshot-only comparisons.

Real camera UI restored70degrees (observed slider), owner prepared again after
negative-control failure, mode full. No scene/device reload or shader formula
change. Evidence frame-control.json/frame-candidate.json/frame-wide-fov.json/
frame-omitted-control.json and images includes actual source SHA pairs.
This proves the tested world fields before late raster actor/optics, not every
moving/stereo/native/final-display configuration.

## Matched Whole-Cost Gate Passed

Same owner/device/QA scene at restored FOV70, same15 source SHA pairs. Each run
submits240frames and retains final120 asynchronous GPU timestamps:

| Mode | Whole Median ms | Whole p95 ms | Specular Median ms |
| --- | ---: | ---: | ---: |
| Original before | 37.879808 | 38.9316608 | 16.515072 |
| Parent elision | 33.357824 | 34.0787200 | 15.400960 |
| Original after | 37.879808 | 38.9316608 | 16.580608 |

Whole median11.9377% lower than BOTH controls; p95 also lower. Predeclared
>=2% / <=5% gates PASS. Equal rounded control totals do not mean stale reports:
CPU/RAF/individual-pass values differ (CPU27.20 vs22.40ms, primary5.767168 vs
5.668864ms); complete distinct reports are retained. GPU timestamps are
quantized and clocks not locked. This is not foreground FPS or100FPS.

Candidate source counter explicitly records240candidate/0original/0fallback/
0comparison during the retained snapshot. Original-before240original; last
original status360 includes idle frames after its240-frame burst, NOT360timing
samples. Both controls have0candidate/fallback/comparison. No poison/readback
diagnostics were armed during timing. Reports preserve actual sample counts,
pass timings and source identities. Final fresh-console errors[] (initial
failed host retained separately); actual menu retirement completed, FOV70 and
original mode restored. No new native/server/visible terminal/tab.

This completes the component and fixed-world quality/cost gates. Do not repeat
them unchanged. NEXT integrate the EXACT measured helper into shared eligible
single-v3 source finalization, preserving full/pair/wet/cloud exclusions and an
internal original-source path for regression comparison. Require byte identity
with these measured modules, production Node/Naga/native/build gates, ordinary
moving-view smoke and public release verification. No tool-overlay/default
promotion without those checks. Full original goal/FPS/startup/parity remains
unfinished; this isolated12% step is not the whole requested result.
