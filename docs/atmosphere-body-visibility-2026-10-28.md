# Exact Unbounded Body Visibility Candidate

## Current Verdict

Fixed same-tab A/B is TERMINAL: no measurable steady-frame improvement.
A55.71..55.77ms vs B55.84..55.90ms; Direct31.39..31.46ms, atmosphere10.55
vs10.62ms. Both1577x1221, P0/1890..1905MHz graphics/7001MHz memory, fixed
camera/Sun/date/objects, same actor GLO field and four NASA photo layers.
Do NOT claim this candidate fixes Planet FPS or promote it on that basis.
No expensive reverse run is needed to reject a positive performance claim.

Saved A/B JPEGs have IDENTICAL decoded RGB in1,121,955static scene pixels
excluding HUD (3,365,865channels, maxDelta0). This is regional screenshot
agreement, NOT lossless framebuffer, full-character or whole-planet acceptance.
No post-B-boot error captured. Raw B events/AX/clock and comparison JSON retained.
Earlier ordinary23.9vs92.8ms were unpaired views/clocks: superseded as evidence
of improvement, not as evidence of the user's original remote slowdown.

Cold async compilation remained many minutes for BOTH. Observed atmosphere
A19.761s/B16.499s, Glass solar177.975s/132.031s, Specular solar176.857s/124.088s.
Cache/process scheduling are uncontrolled; these are not a certified cold-cache
startup speedup. B also contains the earlier shared dry indexed-base candidate,
so it is not a pure isolated whole-app one-change experiment.

Next measurement is the existing Direct per-stage profiler, not another run of
the completed A/B: same tab1570324372, same fixed QA and dimensions, plus
gpuStagePerf=direct. Host diagnostics only (240query pairs); no shader code or
public deployment change. Preserve this new live compiler. Direct31.4ms is the
dominant group in this fixed daylight view, not necessarily every world view.

## Implementation

`shaders/webgpu/ray-intersections.js` now emits `gravityBodyOccluded`.
It uses the same global scalar root, sphere roots, thresholds and footprint
masking as the existing nearest-distance query, but returns true immediately
after an accepted opaque root. Otherwise it retains explicit terrain traversal
and its origin-dependent minimum ray parameter. Directions are not normalized.
Worldless profiles emit constant false, with no terrain dependencies.

`shaders/webgpu/ray-atmosphere.js` uses it ONLY for the unbounded solar
occlusion predicate. View clipping and finite-light distance consumers remain
unchanged. No ABI, pass, uniform, quadrature, terrain resolution, texture,
extinction or energy-unit change. Browser/native use the same shared source.

This cannot eliminate the expensive global root search itself. It saves only
an otherwise unnecessary explicit-patch traversal after a known opaque hit.
An inner sphere based on globalRelief[4] was rejected: that certificate does
not cover explicit DEM-owned valleys and footprint transitions.

## Evidence

- Independent Codex air_shaders review found the boolean specialization exact
  under the preserved gates; no performance or GPU claim from that review.
- `node --test tests/gravity-body-occlusion.test.mjs` executes assembled WGSL
  bodies translated to JS across48,384 mocked root/mask/threshold cases. Tests
  also exercise worldless emission and near-terrain roots below10mm.
- `tests/gravity-body-occlusion-gpu.html`: actual browser GPU readback passed
  24,192 cases per sphere/global variant, with poisoned output and traversal
  counts. Skipped explicit queries3276/3150, respectively. Roots and masks are
  mocked: this proves predicate/control-flow equivalence, NOT geometric terrain
  accuracy, visual agreement, whole-frame speed or solar-query cost attribution.
- Targeted24Node tests passed; later absent-world4passed/1explicit Naga-host
  skip. Historical solar/source hashes remain pinned, using reviewed exact
  adapters instead of replacing the original hashes.
- Canonical native `run-native.ps1 -CheckOnly -LibClangPath ...` passed18.53s,
  including21shared/81profile WGSL modules through Naga and all Rust targets.
  No native application or real native GPU execution from this check.

## Actual Geometry Extension

`tools/gravity-body-geometry-fixture.mjs` extracts the actual shared global
root solver, footprint masking and explicit triangle DDA (not mocked results),
and the terrain ABI constants from the canonical header. The module selector
keeps their reachable closure. Synthetic v1 global heightfield and disabled,
single valley/peak and v2 two-patch atlas packets cover884rays per scenario.
Origin altitude remains separate from the6371000m body radius. Cases include
inside/outside origins, footprint boundaries, tangent rays and nonunit rays.

Actual browser GPU:7072comparisons across8scenarios PASS, errors0. Independent
vertical up/down controls require clear/blocked results; every output starts
poisoned and carries dispatch magic and case identity. `?omit=1` correctly
FAILS on untouched poison; `?mutate=miss` correctly FAILS on a blocked ray.
Retained AX evidence: real-geometry-{pass,omission,miss-mutation}-ax.txt.
This is synthetic geometric correctness, NOT real ETOPO/GLO30 v3/v4 coverage,
an image comparison, native GPU acceptance or a measured query/frame speedup.

Reproduction on the existing trusted server:
`node tools/gravity-body-geometry-fixture.mjs > dist/tests/gravity-body-geometry-fixture.json`
and copy the corresponding HTML from tests into dist/tests, then open
`/tests/gravity-body-geometry-gpu.html`. Focused fixture Node test also passes.

Delegation outcome: Cursor job body-visibility-real-geometry-20261028-v1-56e8ab07
timed out181.184s with EMPTY stdout/stderr and no edits. No paid retry. The
coordinator implemented and executed the extension after its terminal state.
Do not count that job as a successful worker implementation.

## Fixed-View Comparison Protocol

Ordinary candidate reached full reflection readiness; retained snapshot
candidate-ordinary-full-ready-ax.txt. Its near-black initial view and variable
RAF/GPU clocks still do NOT establish image/performance acceptance. Snapshot
of this PC: RTX3060Ti/P5/945MHz graphics/810MHz memory/23.15W, not fixed clocks.

An unmodified public baseline was staged on the SAME local HTTPS origin:
`dist/tests/public-9f78-baseline.html`, using original public app bundle
app.a6e727e496.js/SHA256A6E727E496FB40C3E47A668D1D2C4D15FD172384A60CD35C0FE9A2FC6C5522EC.
Character56ab3e202e and CSSbe87a848e6 match candidate bytes. This is a local
diagnostic copy, not a rollback or deployment. Both use the SAME local assets,
geodata and settings. Existing `qa=planet-shadows` freezes camera/Sun/date/
objects and waits for reflection readiness before presenting. Its startup is
NOT ordinary startup; compare only full-ready rolling GPU groups and images.

Baseline is live in tab1570324372; candidate tab1570324445 is in MENU to avoid
two active scenes. Preserve the live baseline compiler. After baseline capture,
return it to menu and run candidate QA in the other existing tab. A/B plus
reverse control and matched clock/target settings remain OPEN.

Baseline A subsequently completed at16:44:59Z. Saved fixed-a-public.jpg,
fixed-a-public-ax.txt, full compile events and GPU-clock CSV. Full-ready120frame
medians: total55.71ms, direct31.39, atmosphere10.55, trace6.88, Glass3.34,
Specular2.03, output1.11. Actual steady sample P0/1890MHz/7001MHz. The viewport
is1577x1221, QA fov70/f17mm, fixed date2026-09-24T09:00Z, height348.3m,
resident actor-only point field/NASA4layers. Image is daylit, unlike the earlier
ordinary unpaired view. No new production error was captured after baseline
boot; dev.logs retains the TWO earlier intentional negative-test errors across
navigations, so do not misclassify those as baseline runtime failures.

DOM inspection caught a protocol mismatch before accepting B: the other tab's
CSS viewport was1689x1277, not1577x1221. Its still-booting candidate was stopped
through the normal menu (NOT a timeout retry); no B sample is accepted from it.
Corrected B now uses the SAME tab1570324372 as A, at
`/ground/?qa=planet-shadows&framePerf=1&gpuPassPerf=1`, CSS1577x1221 confirmed.
The other tab stays in menu. Wait for the current candidate compiler; do not
reload merely because it takes minutes. Fixed B and reverse A remain OPEN.

Source audit of apparent OFF reflections: app includes the orbital glass ring
in every world scene, so primaryTransmission=true can legitimately demand
Glass even with opaque-surface reflectionsOFF. Existing ensureReflectionPasses
still starts a coupled Glass+Specular chain. Do not simply suppress the chain
based only on enableReflections; that would remove visible transmission.

## Open Acceptance

The full-suite first run exposed historical-source adapters and a mock-only
secondary-sky fixture missing the new predicate. Those adapters were updated;
final full suite:2280tests,2261passed,19explicit skips,0failures,47.263s.
The prior dry indexed-base candidate also required its sky-split test to check
the actual indexed legCount access rather than the former aggregate local.
The parked/untracked secondary-sky fixture received only its mock predicate
adapter; its broader implementation remains outside this candidate's release.

`npm run build` passed; bundleapp.9f9fd92611.js, dirty7bcbae98 provenance,
observed bundling90.8s (separate from data prebuild). Existing trusted HTTPS
server4173 serves it; no server/native-app restart or new tab. The public game
was returned to menu before measuring the candidate to avoid two GPU scenes.
Existing QA tab1570324445 now runs the local candidate Earth with pass metrics.
Atmosphere completed19.080s, directLighting36.788s, and base scene appeared
16:09:17Z. Actual initial image/errors retained as candidate-base-ready files:
astronaut present, environment almost black, no captured console ERROR. This
does NOT accept the intended image; sky/interior/day-state comparison is open.
Local settings observed: sun28deg/135deg/intensity36, atmosphere100%/100%,
cloudsOFF, ambientOFF, reflectionsOFF (optional compilation still running).
Later rolling atmosphere~23.9ms/total79.7ms is NOT an accepted speedup: wall
clock/sun state differs from public baseline, other groups slowed, and RAF is
~1second despite focus=true while optional compilation runs. Do not equate
that HUD FPS with the timestamped GPU interval or claim a paired improvement.

At16:12:19Z glassPrepare completed181.933s and glassExpand started in SAME
tab/scene. Preserve this compiler; final reflection readiness remains OPEN.
Raw startup events retained in candidate-compile-events.json. The remaining
multi-minute cold compile problem is not fixed by this boolean specialization.

Ordinary local image/errors, matched full-ready frame timing and reverse
comparison remain OPEN. Public9f78af7a is unchanged; this is not yet a deployed
fix for the measured atmosphere92.8/total125.4ms Planet bottleneck.
