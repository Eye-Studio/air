# Actual Relief Query Tails

## Actual Data, Not An Axial Fixture

Source is the authenticated tile5/frame22 capture documented in
transport-workload-capture-2026-10-30.md, raw SHA-256
be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48.
All5052 eligible rays retain original pixel IDs and raw origin/direction bits.
The standalone replay compacts them into32-lane workgroups; it is NOT the
original8x8 Expand dispatch, full traceScene, frame timing or foreground FPS.

Actual GPU totals repeat75995queries/3947positive roots/invalid0/errors[].
88rays exceed128queries and all return-1, accounting for29715queries/39.1013%.
ROOT raw receipts actual-relief-tail-report.json and actual-relief-rows.json.

## Step And Branch Evidence

Store-only instrumentation in tools/candidates/actual-relief-trace.mjs records
header/range, initial trace, per-step t/tNext/f/fNext/tolerance/rate/factor,
current/next trace and explicit return-site branch tags. No timing of this code.
It never substitutes field/camera/packet values.1024 recorded steps per selected
ray plus a header use4100vec4 rows; up to8explicit selected indices. Sparse
indices and mutation across await are rejected/snapshotted respectively.

Actual selected indices280/423/571/580 each consumed1024 accepted probes,
0conservative retries,1025queries and returned BUDGET EXHAUSTED, not a certified
shell miss. Instrumented root/query bits match the corresponding original rows.
The step trace does not count a terminal accepted probe as a committed advance.

Explicit branch counts (directional/blend/global-fallback/parent-only):
- 280:127/817/6/74.
- 423:111/127/2/784.
- 571:111/262/2/649.
- 580:138/178/2/706.

DO NOT infer parent-only from w==0 and finite reach: point-blend returns that too.
The first inferred summary is superseded by actual-relief-branch-summary.json.
The current/previous branch is saved before evaluating the next sample, so it
cannot be mislabeled by that next call's private diagnostic tag.

## Diagnostic Budget Check

Selected-ray-only limit16384, NOT a production change, terminates all four by
shell exit:4046/1245/2062/1368queries. All remain MISS. Thus these four exhausted
rays do not demonstrate missing geometry. Do not raise the runtime budget as a
performance fix. The trace stores only the first1024steps and reports truncation;
terminal counters cover the whole run. Root/field/overrelax/tolerance math is
unchanged. GPU report/errors and exact rows are actual-relief-budget16384-*.

## Parent ERP Candidate

tools/candidates/parent-erp-directional.mjs changes only the parent-only bound
in SpecularExpand/untraced replay, retaining canonical field and solver bodies.
Admission: v3/parentVersion1, full4x4 ERP rectangle in weight-one core, exact
south-increasing grid/half-cell layout, reach capped before point entry and
pre-node-load effective-rate gate. Other domains use the original trace.
Continuous CPU derivative tests1700cases and actual Naga pass, but numerical
margins remain EMPIRICAL, not portable f32 field-jump/root-equivalence proof.

Actual5052GPU roots are bit-identical, errors0. v1 reduces75995->64242queries,
but isolated ABBA timestamps only3.989504->3.907584ms (~2%). A cost-only grazing
gate v2 yields65026queries and3.858432->3.837952ms (~0.5%). Different dispatch
mapping, other workload/clock limitations and tiny gains do NOT justify default
promotion. The parent-only mechanism alone has no useful demonstrated cost win.
Both versions' raw reports are parent-erp-actual-timing.json and
parent-erp-grazing-v2-timing.json. v1 assets/source were frozen before v2 edits.

The dominant817-step point-blend path is unaffected by the parent-only hook.
Any follow-up composition-bound candidate must preserve F=(1-w)Fparent+wFpoint,
bound the weight derivative and parent/point difference across the FULL shared
reach, retain canonical fallback and validate actual query cost before scene work.
No default renderer edit, main promotion or deployment has happened here.

## Composed Blend Candidate And Actual GPU Gates

`tools/candidates/blend-erp-directional.mjs` composition-v1 applies parent-v3
and changes only the point-blend trace bound in SpecularExpand. The field,
root solver, budget, tolerance, overrelaxation and resource ABI remain unchanged.
Parent-v3 requires its component field >0.05; interior/near-band cases retain
the original fallback. This is a safety restriction, not a performance knob.

For F=(1-w)Fp+wFq, the candidate bounds the component derivatives plus
max|Hq-Hp|*|w'| over the shared point-cell/ERP reach. Weight rates sum both
active blend axes. ERP node extrema, signed coordinate rates and parent-height
variation bound the difference term. Unsupported cases use the original bound.
The outward f32 margins remain empirical, not a portable mathematical proof.

Actual captured5052 rays:3947positive roots, zero root-bit differences/errors;
queries75995->63616, maximum1025->490. Alternating ABBA timestamps with4warm,
16measured trials and8dispatch batches: original3.883008ms vs1.826816ms.
This is compacted active-ray query cost, NOT full-frame time or foreground FPS.
ROOT evidence: blend-erp-composition-v1-timing.json and matching rows.json.

Independent enclosure fixture uses the1384 explicit branch3 trace states and
their original ro/rd/committed-t bits, not reconstructed camera rays. It tests
17positions per admitted segment, plus a paired zero-rate negative control.
Actual GPU:1384normal/1384control admitted; normal violations0/max excess0;
control sample violations22799/max excess0.535034m; invalid0/errors[].
These are sampled values, not continuous/global coverage. ROOT evidence:
blend-erp-enclosure-report.json, rows.json and blend-erp-enclosure.jpg.

Full source suite with actual Naga validator:2682tests,2681pass,0fail,1skip,
61.074s. ROOT log .air-agents/actual-relief-blend-final-tests.log; exec31210
terminal0. A same-document full-scene candidate/reference/candidate comparison
completed below; no public deployment was changed by this investigation.

## Full Scene And Shared Runtime Integration

Same-document C/R/C,240submitted GPU frames per arm, final120timestamps:
wholeGPU47.415296/57.344000/48.660480ms;
SpecularExpand8.192000/18.284544/8.257536ms. No timestamp truncation/errors,
document visible/focused. Both candidates'629000decoded JPEG ROI pixels match
reference exactly. This is15.1..17.3% less wholeGPUtime in this fixed view,
not foreground FPS, locked clocks, rawHDR or all-scene acceptance.
ROOT blend-erp-scene-summary.json and c1/r/c2 receipts/images preserve evidence.

Shared runtime IIFE shaders/webgpu/ray-relief-directional.js now implements the
same exact WGSL, without tools dependencies; stage manifest applies it before
pruning only to SpecularExpand. Browser dry world-relief capability defaults ON,
explicit OFF retains original; native builder is shared but needs global-relief
profile data, which native currently lacks. Four profile variants/all five
stages match the GPU-tested source exactly,20actual Naga validations pass.
See docs/relief-directional-runtime-2026-10-30.md for remaining release gates.

Read-only independent review refined the ideal radius argument: a parent
component may cross zero before the blended first root. ERP reach/grazing limits
and radius padding give the geometric argument instead; this is NOT a portable
f32 certificate. No algebra/sign/nonunit-direction flaw was found in composition.
