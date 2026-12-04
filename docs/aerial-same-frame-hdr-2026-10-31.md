# Same-Frame Aerial HDR Gate

This continues the OPEN moving/HDR quality gate of
`docs/aerial-field-cost-admission-2026-10-31.md`. Do not repeat its completed
ground cost OFF/ON/OFF trial or the rejected masked-quad optimization. The field
admission stays OFF until ordinary policy enables it; main-index `#adaptiveAtmosphere`
is checked by default for Earth but only qualifies clear/dry in-shell views—not a
global atmosphere disable. Rocket defaults unchanged. Public3745 startup release
does not admit the RGB port.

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

## Rocket Browser HDR (2026-12-04)

Checkout `ae94b67a0`, local Chrome WebGPU loopback, RTX 3060 Ti, dry mono
Rocket, `aerialCompare=1` at boot, 1097×570 render (625290 pixels/capture).
Each capture compares stored canonical versus field HDR for the same real frame,
GBuffer, scene uniforms, terrain16, global relief18, and input color. This is
canonical-versus-field parity per active relief input, not a terrain bank A/B
trial and not a smoke or particle correctness test. Predeclared relative gate
unchanged (`docs/agent-status.md` records provider fix at an earlier commit;
this delivery does not repeat that pad capture).

| Pose | Active input | Frame serial | Gate | Max relative RGB | Failed RGB components |
| --- | --- | --- | --- | --- | --- |
| Stationary pad, camera 406.389 m | `single-point-v3` | 5208 | PASS | 0.702576% | 0 |
| t=5.00 s thrust, HUD altitude 542.19 m, camera 577.513 m, 80 smoke particles | `single-point-v3` | 5769 | FAIL | 1.291793% | 55150 |
| Same ascent pose | `point-pair-v3-v4` schema 4 | 11670 | FAIL | 1.309707% | 49739 |

Pad stationary observation stays within the provisional budget. After five
seconds of sustained thrust on a paused follow-camera pose **without** the RGB
transmission overlay, both active relief inputs exceed the same budget (table
above). Field default admission remains OFF. No promotion or deploy from this
baseline checkout alone.

## Observed Earth HDR (2026-12-04, commit `80ff42a5b`)

**Scope:** this worktree checkout `80ff42a5b`, RTX 3060 Ti Chrome WebGPU
loopback, no GPU console errors, 1097×570 (625290 pixels/capture),
`aerialCompare=1`. Stationary mono Earth “ball” ray view, active
`single-point-v3` relief with clear/dry Jolt, not compared against shipped
main, temporal stacks, native, or other platforms. Isolated runtime evidence on
the integrated main-tree RGB port snapshot; existing Earth and Rocket admission
rules and preferences are unchanged.

**HDR parity** (stored canonical versus field `rgba16float` before tonemapping,
same real frame, GBuffer, scene uniforms, terrain16, global relief18, input
color): frame serial **9782**, camera height **342.3564 m**,
`bodyCoverage=0.5`, predeclared per-component budget unchanged.

| Gate | Pixels | Max relative RGB | Max absolute RGB | Failed RGB |
| --- | --- | --- | --- | --- |
| PASS | 625290 | 0.0968992% | 0.000244140625 | 0 |

Finite RGBA; zero failed components. Does not supersede discrete multi-view
05ea Earth captures, prove continuous motion/stereo/water/cloud acceptance, or
imply default field admission.

**Field cost** (same stationary pose, `focus=true`, separate ON/OFF/ON legs,
n=120 whole-frame GPU samples per leg; produce/resolve timings on field-ON legs
only): median/p95 whole-frame GPU ms **31.06 / 33.89** (ON1), **33.26 / 37.30**
(OFF, canonical atmosphere pass median **9.47** ms), **31.59 / 33.96** (ON2).
Field produce/resolve medians were **3.18 / 3.87** ms (ON1) and **3.21 / 3.87**
ms (ON2). The timing legs used ordinary frames, not HDR captures. This measures
one pose, not a change versus production or a general FPS gain. Settings restored; test tab and
local server closed. This docs batch did not build, rerun CPU/GPU tests, or
archive raw HDR planes.

## Isolated main-tree RGB port (2026-12-04)

This worktree integrates binding **11** `aerialFieldTransmission` (second
quarter `rgba32float` plane), scatter on binding **10**, and an **8** storage-texture
per-stage resolve cap (`webgpu.js`, `webgpu-device-session.js`; previously **7**
sufficed). `prepareAerialField` rejects below **8** and leaves canonical atmosphere
unchanged. No public UI control; field admission and Rocket defaults unchanged;
RGB port is **not** released. Coordinator **43** CPU/Naga tests pass on this
snapshot; this docs batch did not rerun tests, build, or browser GPU.

**Runtime:** one stationary Earth HDR plus ON/OFF/ON GPU sample on commit
`80ff42a5b` is recorded above; Rocket integrated-tree HDR and multi-pose Earth
acceptance remain open. Do not merge the RTX overlay table below into main-port
acceptance.

## Observed Rocket RGB QA HDR (2026-12-04, overlay only)

**Scope:** matched `ae94b67a0` browser snapshot with **only** the three-source-file
RGB transmission overlay from `16694a9a0` (not the integrated main-tree port above);
RTX 3060 Ti Chrome WebGPU loopback,
1097×570 (625290 pixels/capture), `aerialCompare=1`. Compares stored canonical
versus field `rgba16float` HDR before tonemapping on the same real frame inputs.
QA candidate only: field admission stays OFF in production defaults,
presentation/readback contracts unchanged, no render-output FPS claim.

**Follow-camera ascent** (paused pose, thrust t=5.00 s, HUD altitude 542.19 m,
80 smoke particles, camera height 577.5133 m):

| Active input | Frame serial | Gate | Max relative RGB | Max absolute RGB | Failed RGB |
| --- | --- | --- | --- | --- | --- |
| `single-point-v3` | 13589 | PASS | 0.0914913% | 0.000244140625 | 0 |
| `point-pair-v3-v4` schema 4 | 23920 | PASS | 0.094162% | 0.000244140625 | 0 |

Predeclared per-component budget unchanged; finite RGBA; zero failed components.
Does **not** retract the earlier ascent FAIL rows on bare `ae94b67a0`; does **not**
prove continuous motion, stereo, smoke correctness, or useful-view cost admission.

**Stationary pad** (separate capture, active `point-pair-v3-v4` schema 4,
`focus=true`): A/B/A with field produce and resolve GPU timings on the middle
leg only. Whole-frame GPU median/p95 ms over n=120: 52.36/54.33 (A),
43.68/45.55 (B), 52.23/54.07 (A2). Canonical atmosphere pass median 18.09 ms on
A and A2 (field OFF); on B field produce 2.95 ms and resolve 7.41 ms. Diagnostic
capture work; not foreground FPS or rollout evidence.

**Hook:** follow-frame aerial comparison may force private canonical/field HDR
outputs even when `bodyCoverage=0` would reject ordinary adaptive field
admission—parity instrumentation only, not enabled default behavior.

**Source checks (overlay milestone):** prior overlay integration used a smaller CPU
suite; main-tree port above is covered by **43** CPU/Naga tests (coordinator). This
docs batch did not rerun tests, build, browser GPU, or archive raw HDR planes.

## QA RGB Transmission Plane (2026-12-04)

Isolated candidate on main tree and prior QA overlay; field admission stays OFF,
no UI toggle, presentation/readback contracts unchanged, not released.

Prior quarter-density storage projected
`AtmosphereTransport.transmission` to luminance on binding 10 and rebuilt a gray
transmission vector at resolve, which removes unequal R/G/B channel data before
homogeneous depth ratio. QA adds binding **11** `aerialFieldTransmission` as a
second `rgba32float` quarter plane (`ceil(W/2)×ceil(H/2)×16` bytes each; two
planes per view). Binding 10 still stores scatter RGB plus legacy luminance alpha
for admission OFF scalar comparison. Invalid quads clear **both** planes to
`vec4(0,0,0,-1)` before the depth/normal gate. RGB runtime resolves load binding
11 and rescale scatter plus per-channel Beer transmission; legacy vec4f sources
keep vec4f rescale and never read binding 11.

**RHI binding contract (2026-12-04):** `AERIAL_FIELD_ENTRIES` now lists binding
**11** on produce (write) and resolve (read). Producer resolve stage storage
counts: **4** and **8** (`atmosphere` six + field planes 10/11). Production
`requestDevice` caps `maxStorageTexturesPerShaderStage` at **8** (`webgpu.js`,
`webgpu-device-session.js`); RGB field admission fits that cap and does **not**
raise global limits. Hosts at **7** cannot compile field resolve; preparation fails and rendering
stays on canonical atmosphere (no silent partial RGB plane). Alternate designs
(sampled quarter textures or storage buffers) remain separate from this storage
binding contract. `prepareAerialField` rejects when the device limit is below **8**.

Without the RGB transmission plane, ascent HDR FAIL on both relief inputs
(serials 5769/11670) remains the `ae94b67a0` baseline observation. A **QA-only**
three-file overlay from `16694a9a0` on the matched browser snapshot now passes
the same provisional gate on the follow-camera ascent pose below; that is isolated
candidate evidence, not default admission, deploy, or release behavior.

**Next distinct approach (decision evidence):** thrust-off / zero-smoke isolation
at ~577.513 m remains useful to separate particle-heavy view content from
transport; pair-only automatic preparation/current-view admission remains a
separate open cost gate, not a substitute for HDR or useful-view cost acceptance.

## UI Fix And Next Gate

Frozen05ea fieldset expanded over settings because intrinsic minimum width
overrode max-width. Followup adds min-width0/explicit responsive420px/wrapping
pre text/z8 below settings z12. Browser UI-only fixture using exact updated
component measured420px at viewport1577, no horizontal overflow; overlying
settings button clicked successfully. No GPU/game starts in that fixture;
post-fix full GPU captures not repeated.

Observed Earth mono HDR gate POSITIVE at05ea, not universal default admission.
Rocket pad (406.389 m, serial5208) PASS on bare `ae94b67a0`; ascent with smoke
FAIL there (serials5769/11670) but PASS under the QA RGB overlay on follow-camera
serials13589/23920 (evidence above, not shipped). Next missing release gates
remain useful-view cost admission (especially sky-heavy inside-shell), scoped
ordinary policy with safe history publication, thrust-off/smoke isolation, and
continuous-motion proof—not another unchanged05ea Earth capture, old ground C/R/C,
or treating QA HDR as default enablement. Public runtime stays3745; integrated RGB
port Earth evidence is the `80ff42a5b` stationary capture only (not shipped
main); RTX overlay HDR is isolated candidate evidence only.
