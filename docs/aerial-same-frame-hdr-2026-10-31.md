# Same-Frame Aerial HDR Gate

This continues the OPEN moving/HDR quality gate of
`docs/aerial-field-cost-admission-2026-10-31.md`. Do not repeat its completed
ground cost OFF/ON/OFF trial or the rejected masked-quad optimization. The field
remains OFF by default. Public3745 startup release does not change this decision.

## Predeclared Provisional Error Budget

Compare stored rgba16float HDR before exposure/tonemapping, SAME real view/frame
and GBuffer/scene uniforms/terrain16/global relief18/input color. All RGBA values
must be finite. Per RGB component require
`abs(candidate-baseline) <= 1e-4 + 0.01 * max(abs(baseline), 0.01)`.
No component may exceed that budget. Report maximum/mean/tail errors and worst
pixel, not only averages. F16 storage quantization limits remain explicit.
This is a provisional numerical gate, not proof of artistic/temporal quality.
No threshold relaxation after seeing results; a failure keeps defaults OFF.

## Ownership And Layers

`engine/render/hdr-pair-error.mjs` owns portable CPU metrics; no DOM/GPU/game.
`rhi/webgpu-aerial-comparison.js` owns two private HDR outputs, a private field
owner and two padded readbacks. Bounded one pending request, same encoder/input
snapshot, mapping only after submission; close drains mappings before destroying
owned buffers. Borrowed scene/targets remain untouched. Metadata records frame
serial, target generation, view slot/rectangle, source and current-view parameters.
Frame-target hook runs before ordinary atmosphere but does NOT redirect its
presentation output, change canonical math, or enable the approximation.

Browser `aerialCompare=1&framePerf=1` on exact loopback exposes manual preparation
and one-next-real-view capture. No automatic capture/readback or public UI/GPU
allocation. Unsupported/failed captures remain visibly failed. Captured frames
do extra work and MUST NOT count as performance evidence. No new native runtime
feature is claimed; shared WGSL is unchanged.

With `gpuPassPerf=1`, the shared encoder timer labels the private work
`aerial-comparison-canonical`, `aerial-comparison-produce`, and
`aerial-comparison-resolve`. Use these only for same-input pass-cost
diagnostics: fixed execution order can affect cache behavior. The HUD retains
the last complete nonzero pair, and frames with identified comparison passes
are excluded from ordinary GPU rolling statistics. Partial pairs cannot
replace a complete pair. Comparison-frame totals are not ordinary FPS.
Chrome pass-timer smoke, 205cd5b3e, lit 1 km Orbit: serial 582 passed HDR
and reported 13.57 ms canonical, 3.15 ms produce, 6.09 ms resolve. Another
capture had a 2.88 ms canonical sample without a retained pair. The live
run exposed the frame-target factory dropping the private prefix; it now
forwards the options. Single-sample cost is not sufficient for promotion.

Chrome at 73294e30c, same daylight 1 km Orbit route, ETOPO60 35/12:
seven retained pairs (serial: canonical/field total ms, rounded by HUD):
4608: 2.49/1.77; 4612: 8.39/3.60; 4629: 3.54/1.57;
4646: 2.82/3.08; 4654: 2.62/1.44; 4660: 6.42/3.41;
4664: 9.83/11.86. Each HDR capture had zero failed components.
Separate medians 3.54/3.08 ms, five wins and two losses; the highest
observed field cost exceeded the highest canonical cost. No promotion:
small cohort, fixed pass order, uncontrolled clocks and double dispatch.
Subsequent private captures alternate canonical-first and field-first and
record the actual order in `metadata.passOrder`. The output bindings and
normal presentation never alternate. Separate results by order before
interpreting pass savings; this still is not a frame-pacing benchmark.

Chrome at 2e6c1d3ad, lit nadir 1 km, same resident ETOPO60 window.
Canonical-first serials 4683, 4697, 4719, 4731, 4755, 4770:
2.69/2.36, 7.54/6.23, 6.75/3.21, 3.01/1.38, 11.21/5.05, 9.70/4.92 ms.
Field-first serials 4690, 4707, 4723, 4751, 4765, 4779:
7.60/5.64, 2.69/3.41, 8.19/3.34, 5.31/2.03, 7.60/3.15, 8.65/3.80 ms.
All twelve HDR comparisons passed. Field wins 6/6 and 5/6 in respective
orders; pooled medians 7.57/3.38 ms. Stronger pass-cost evidence for this
view, not an ordinary single-path whole-frame result or motion/low-sun gate.

For whole-frame verification, use the same local Orbit route with
`aerialAuto=1&gpuPassPerf=1` instead of `aerialCompare=1`. The descent panel
can now select canonical or RGB field without restarting. Wait for the
requested dispatch to show in the pass inventory, reset frame timings, then
collect A/B/A windows with identical camera, resolution and reflection state.
The controls are local QA only and do not persist a graphics setting.

Single-path Chrome WebGPU A/B/A at 25e54fb5d, same lit 1 km nadir and ETOPO60
35/12, 1097x570 render, 2195x1140 display. Glass and Specular were dispatched
in all arms. After preparation and each switch, captured 120 samples:

| Arm | Full GPU median / p95 ms | Scene present median / p95 ms |
| --- | ---: | ---: |
| Canonical A | 10.42 / 11.01 | 29.20 / 37.62 |
| RGB field B | 9.44 / 10.03 | 33.10 / 38.03 |
| Canonical A | 10.45 / 11.01 | 33.30 / 37.60 |

Canonical atmosphere median 2.49 ms in both controls; B produce/resolve
0.72/0.59 ms. This confirms a roughly 1 ms GPU saving for this view, not
an improvement in presented cadence. No default promotion or general
low-sun, motion, other device, or cold-start acceptance.

Cadence follow-up at 8695f64bf, canonical only, same lit Orbit waypoint.
With Glass and Specular active, Chrome reported visible/focused and Sim cap
unlimited. Rolling medians (120 samples): RAF 33.20 ms, scene submit interval
33.30 ms, measured CPU work 1.00 ms, GPU encoder 10.16 ms. Counts were 3406
RAF / 3405 scene, with no internal throttle, background, or upload skips.
An earlier pre-reflections window reached RAF median 16.80 ms. This isolates
the observed cadence to callback delivery in that run, not the reason for
Chrome's cadence or actual screen scanout. Compare idle RAF and per-pass
profiling OFF before assigning the limit to GPU, browser, or compositor.

The local control `/tests/idle-raf-cadence.html` loads no renderer. Chrome
stayed visible and focused across 120 idle intervals: 16.70 ms median,
16.80 ms p95, and one 283.40 ms maximum. This rules out a fixed 30 Hz
limit for the idle tab in this environment, not under-load browser or
compositor scheduling. The next comparison needs the same scene without
per-pass queries.

On b06abfc28 the same lit Orbit waypoint without `gpuPassPerf` retained
ETOPO60 35/12 and reported Specular Solar ready. After warmup, 120 samples:
RAF 33.30/41.70 ms median/p95, scene submit 33.40/41.70, CPU 0.90/1.71,
GPU 10.68/11.28 (full-encoder timestamp still enabled). No engine skips.
Detailed per-pass instrumentation is not necessary to reproduce the ~30 Hz
cadence. Separate sessions and variable startup RAF do not isolate the
remaining full-frame timer, compositor load, or browser scheduling policy.

Local `framePerf=1&framePerfCpuOnly=1` now keeps the CPU/RAF/scene HUD but
does not create a GPU timer or request timestamp capability for that view.
The flag is exact and loopback-only; confirm the HUD reports
`local CPU-only profile` before using it as a timestamp-off control.

Runtime at 45c46baa1 confirmed that reason in Chrome on the same lit Orbit
waypoint, 1097x570 render / 2195x1140 display and ETOPO60 35/12 resident.
After Specular Solar was ready, 120 samples: RAF 33.30/41.21 ms median/p95,
scene submit 33.30/40.52, measured CPU work 0.80/2.50. 3084 RAF versus
3083 scene frames with no internal skips. Thus no GPU timer was needed to
reproduce the cadence. The remaining split is canvas/presentation work
versus browser/OS scheduling under load, not a proven GPU compute limit.

The local CPU-only Orbit descent route accepts `offscreenDisplayQA=1`.
Confirm `offscreenDisplay: true` in the QA panel. The normal final blit
uses a private render attachment of the same canvas size and format;
there is no current-texture acquisition or visible scene presentation.
Compare callback and scene submission intervals, not screen FPS.

Chrome at 7e96fb682 confirmed the offscreen flag, CPU-only mode, ETOPO60
35/12 and Specular Solar ready at the same resolution. Two warmed windows
of 120 samples: RAF median/p95 26.15/42.21 then 33.30/34.91 ms; submit
26.90/42.91 then 33.30/36.76 ms. No engine skips. Removing canvas acquisition
was insufficient to prevent the ~33 ms cadence; the separate-run control
does not quantify compositor cost. Investigate variation with GPU workload
while holding output mode fixed; do not treat offscreen submit as scanout.

On the same offscreen route with upscaling enabled, the geographic QA
panel offers render scales 2 and 4 and resets rolling samples at each
switch. Both keep output at window dimensions. Verify HUD render/display
dimensions and let resized histories settle before reading each A/B/A
window. These controls do not write persistent settings.

Chrome at f3c6a4082, one warmed offscreen CPU-only session with ETOPO60
35/12 and Specular Solar ready, output fixed at 2195x1140. For 2/4/2
(1097x570 / 548x285 / 1097x570), 120 samples each: RAF median/p95
16.80/34.00, 16.90/34.01, 16.85/34.31 ms; submit 17.00/34.13,
17.20/34.53, 17.10/34.90 ms. No engine skips. This session did not reproduce
the sustained 33 ms median; quartering internal pixels did not improve
the cadence or remove the doubled-interval tail. Do not lower production
resolution on this evidence or treat it as a GPU workload measurement.

## Required Evidence

Unit adversarial/padding/F16/finite controls; actual owner layout/ordering/close
tests; real runtime with authentic active relief and same-frame finite outputs.
Capture near/raised/moved views and low/bright Sun including boundaries. Preserve
source/view metadata, console, image and numeric report. Ground cost is already
positive; sky-heavy inside-shell cost, moving/stereo quality and public/native
acceptance remain separate gates before any default admission.

## Implementation Checks

Independent Codex worker implemented only the private owner, portable analyzer
and their tests; coordinator integrated RHI/frame ownership and browser QA.
Read-only integration review found no actionable bug. Focused35 tests pass,
including private-output bindings, F16/padding/poison, map failure/timeout, close
drain, actual frame ordering and unchanged presentation. Final full suite2775
tests/2750 pass/0 fail/25 optional-host or opt-in skips,56.244s. Initial full
suite exposed one stale isolated frame-encoder VM without aerialComparison;
fixture now explicitly models absence, retaining cooperative/stereo assertions.
Shader assembly passes; unchanged WGSL does not mean new GPU runtime acceptance.
Clean build and actual captures are still pending at this checkpoint.

## Actual Observed HDR Gate

### Spectral Orbit follow-up

Local Chrome WebGPU, revision 43d248ad1, dry Orbit, ETOPO60 window 35/12
resident, without GLO-30. Use loopback with
`scene=orbit&framePerf=1&aerialCompare=1&orbitDescentQA=1&geoLat=23&geoLon=0.05&geoHeight=1000&geoSun=1`.
Prepare, then compare the next real view; presentation stays canonical. Frame
149, regional-v1, 1097x570 and stride 8960: all 1,875,870 stored RGB components
passed the original tolerance. Max/p99 absolute 0.00048828125/0.0001220703125;
max relative 0.0009765625, with a worst-absolute baseline component of
0.50244140625. This qualifies one lit downward view only. It does not qualify
the horizon, motion, default admission, or GPU/FPS cost.

The next local run at 583279fd9 added `geoPitch=-1` to the same URL.
Serial 205 retained regional-v1 and ETOPO60 35/12. At 1097x570 all
1,875,870 RGB components passed: max absolute 0.000244140625, p99 zero,
max relative 0.000505050505. The worst pixel was (574, 569), and the
comparison metadata reported body coverage zero. This confirms HDR error
on this horizon view with the exact fallback available, not meaningful
quad reuse at the horizon, automatic selection, motion, or frame cost.

Clean05eaebfa6c7aae376285f9451584c7d29272cdcf build151.2s/dirty=false,
app.e02c51b963.js/character.44fe4b5128.js. Offline native check passes32.94s
with52 existing warnings; no native comparison execution claimed.

Same existing Chrome tab, ordinary Earth with loopback framePerf/aerialCompare/
lazyPrimaryTransmission. Actual full source/v3 fine2332816/point2695220, active
Copernicus/ETOPO terrain/Jolt collider and NASA/WorldCover imagery. Initial view
lat23/lon.062/height1000m/geoSun1; ordinary camera-mode button returned to actor.
Cohort camera panel was NOT installed without reliefSourceCohorts; no east/v4
transition claimed. Five paired HDR captures,788x559/stride6400 each:

| Case | Frame | Max Absolute RGB | Max Relative RGB |
| --- | --- | --- | --- |
| Raised1000m |150|0.00048828125|0.0009765625|
| Actor-view342.9m |218|0.000244140625|0.000819000819|
| Sun azimuth14/elevation23 |416|0.0000152587890625|0.000875656743|
| Elevation85/intensity120, reflections preparing |524|0.001953125|0.000896860987|
| Same bright setting, reflected input fully ready |655|0.00048828125|0.000759878419|

All1321476 RGB components per capture meet the predeclared gate, finite RGBA,
zero failed components/GPU console errors. Bright case includes actual stored
HDR2.177734375, not only near-black equality. Total2202460 pixel pairs. These
are discrete changed views/Sun, NOT continuous motion/temporal/all-eye proof or
an error bound for arbitrary rays. Presentation stayed canonical. Initial cases
had reflections OFF to isolate primary transport; final case base reflections
READY. Glossy/indirect idle; no water/cloud/stereo acceptance. Preferences restored
to reflectionsON and Sun28/azimuth135/intensity36 before menu retirement.

Observer readiness milestones record FIRST observations, not final Specular
readiness after a later setting change; use full-bright-host/compiler for final
case. Lazy Glass stayed unrequested, not a positive Glass optics/coverage test.
Reports/host/compiler/errors/images/summary/retirement:
`docs/evidence/aerial-hdr-05ea-2026-10-31/`. HDR readbacks analyzed in-memory;
full raw planes NOT archived for offline recomputation. Menu retired636685.6 ->
636726.8ms (41.2ms),729 real frames/0 generated/errors0. No new GPU cost/FPS
trial repeated; diagnostic capture frames do extra work.

## UI Fix And Next Gate

Frozen05ea fieldset expanded over settings because intrinsic minimum width
overrode max-width. Followup adds min-width0/explicit responsive420px/wrapping
pre text/z8 below settings z12. Browser UI-only fixture using exact updated
component measured420px at viewport1577, no horizontal overflow; overlying
settings button clicked successfully. No GPU/game starts in that fixture;
post-fix full GPU captures not repeated.

Observed mono HDR gate POSITIVE, not universal default admission. Next missing
release gate is useful-view cost admission (especially sky-heavy inside-shell)
and scoped ordinary policy with safe history publication. Do not repeat these
unchanged five captures or old ground C/R/C. Public runtime stays3745; candidate
is working-branch only.
