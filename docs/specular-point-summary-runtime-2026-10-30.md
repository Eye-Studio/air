# Exact Summary Owner And Specular Runtime Candidate

Private candidate, not production/main/default/native admission. Existing source
and isolated query findings: point-summary-publication-audit-2026-10-30.md;
ROOT docs/point-trace-summary-2026-10-30.md. Old numeric fixture is not rerun.

## Scoped Port

Canonical existing CPU table builder and packet adapter were review-ported to
engine/terrain/point-trace-summary.mjs and point-trace-packet.mjs. They compute
exact f32 4x4 reductions, append aligned generation-owned tables to unchanged
nodes/descriptors, use reserved contract metadata offsets and bound storage.
shaders/webgpu/ray-point-trace-summary.js replaces only the canonical reduction,
not interpolation, root stepping/retries/tolerances, normals or height data.

rhi/webgpu-scene-buffers.js adds an opt-in pointTraceSummary owner:70,771,100byte
capacity, device binding/buffer checks before allocation, copied/validated raw
packet plus derived nodes+tables published together. Replacements derive fresh
tables; origin rebases validate every immutable frame bit before writing ONLY
12-byte anchors. Opt-out retains old capacity/raw bytes/128-byte frame updates.
No atmosphere content-version/cache branches were ported from ROOT WIP.

Open transaction guards remain: no rebase before transaction finalization.
Actual extracted RHI wrapper tests use the REAL summary owner and two view
bindings, checking rollback, table/frame generations, finalized rebases, abort
cleanup, and failure creating the second view binding. CPU owner tests do not
prove actual streamed GPU publication or maximum allocation availability.

## QA Topology

tools/candidates/specular-point-summary.mjs derives ONLY dry global compact
SpecularExpand. All other graph bytes and manifest are identical. Both comparison
arms use the SAME summary-owning GPU buffer; the original shader ignores the
extra metadata/tables. Reference therefore isolates calculation vs lookup, not
different geometry or upload policies. Root source/helper and CPU tests reused.

The bundled point-summary-qa module captures the reviewed owner BEFORE ordinary
app replacement. point-summary-owner-host installs it before the transport graph
wrapper. Tests execute the actual bundle and injected start function. No ordinary
app bundle, index or native assembler capability is changed by staging this QA.

Reproduce node tools/stage-transport-comparison-qa.mjs point-summary <served-dist>.
Use the existing /ground/transport-comparison-runtime.html fixed planet-shadows
view with framePerf/gpuPassPerf/gpuStagePerf=specular/gpuBurst=1/
gpuBurstStart=manual/arm=candidate. One document/device, menu-only arm switching.
Verify actual assembled arm, settings and device lease, wait ALL required passes,
then each bounded240-frame report/image/errors. Compare reference and reverse.

Current staged source: candidate bundleeabab3792f0f8ba49afd66a814394c9896f192a562d48455ae771e1b0e54c367,
HTML6ba6f24b89bfeba8c9fb07a3ad134f3bd2207bd9866a1a477157736254041861,
host19cb0c5663efbcc01021adab1fb01cec2ca29e6741df558214b1e7969bdc50f2.
Host difference vs older staged12a hash is newline normalization, samefd90 source.
Base served rendererb4413a60, public-render equivalentbc7877c9; QA overlays only.

Actual fixed scene completed all required pipelines and the C/R/C gate below.
No ordinary/native/public admission or useful whole-frame win is established.

Final source suite2540PASS/0FAIL/1skip,2541total55.914s with actual Naga.
Two bundle/injection tests and18owner tests include the real RHI two-view
wrapper. Open transaction rebase is intentionally rejected, not bypassed.

## Actual Full Scene Gate

Same document/device1, leases1/2/3, fixed348.3m camera/17mm/daylight/date/seed.
Visible settings saved: reflectionsON,reflection shadowsON,optimizationON,
blurOFF,140m max,analytic shadows/CPU character,ray mode. Atmosphere and required
glass/specular were ready; each arm240submitted frames/120timestamp samples,
no query truncation. These are GPU costs, NOT foreground/browser FPS.

| Arm | Whole GPU median ms | SpecularExpand median ms |
| --- | ---: | ---: |
| Candidate | 65.830912 | 18.251776 |
| Reference | 65.929216 | 18.743296 |
| Candidate reverse | 65.929216 | 17.989632 |

Component gain0.49..0.75ms, but whole-frame benefit is NOT demonstrated.
Do not repeat unchanged scope or promote defaults as an EarthFPS fix. This
candidate reserves50MB extra capacity; its cost/benefit is not justified by a
clear whole-frame gain. Wider pass use/ordinary capacity/crossplatform admission
remain separate, not accepted from the small isolated3.1% query result.

Both1577x1119candidate/reverse JPEGs match reference exactly in unobstructed
ROI(0,180,840,800):2,016,000RGB components,0differences. Not a universal HDR or
ordinary terrain-photo quality certificate. All three console error captures[];
menu retirement and same-device reentry succeeded with18cachehits beforelease3,
zero pending pipelines. Raw reports/settings/session and jpg/errors in ROOT
docs/evidence/planet-regression-isolation-2026-10-30/point-summary-scene-v1-*.
Single clock observations candidateP0/1905MHz/7001MHz andreferenceP0/1890/7001,
not a per-frame locked-frequency trace. Reference/candidate both use expanded
owner; ordinary raw-owner allocation was not an additional baseline here.

Actual GPU startup/layout/allocation did not report errors for the streamed
actor packet. Max1025-square dual-window141.5MB transaction peak still lacks
real allocation acceptance. Menu keeps old precision links from the old base
bundle; the separate QA DOM cleanup exists in source but was not rebuilt here.
Current tab is back in menu, no scene GPU work. Main/public unchanged.
