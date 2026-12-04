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
seconds of sustained thrust on a paused follow-camera pose, both active relief
inputs exceed the same budget by similar margins. That pattern matches shared
view content (ascent altitude, body/plume/smoke in frame) more than a single
bank-specific transport bug, but this capture alone does not isolate which
contributor dominates. Field default admission remains OFF. No promotion,
deploy, or repeat of the stationary pad HDR capture in this batch.

## QA RGB Transmission Plane (2026-12-04)

Working-branch candidate only; field admission stays OFF and presentation/readback
contracts are unchanged. Prior quarter-density storage projected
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
raise global limits. If a future host stayed at **7**, options stay separate
planes on **sampled** `texture_2d` bindings (scene group already has float
textures) or a quarter **storage buffer**—not a second storage texture on group
1. `prepareAerialField` rejects when the device limit is below **8**.

Ascent HDR FAIL on both relief inputs (serials 5769/11670) is **not** claimed
fixed until a measured same-frame Rocket capture passes the predeclared gate.

**Next distinct approach (decision evidence):** one matched ascent-altitude pose
with thrust off and zero live smoke particles, holding camera near 577.513 m, to
see whether HDR excess persists without particle-heavy content—without treating
the result as a smoke simulation acceptance test. If parity recovers, follow with
targeted transport diffs between `single-point-v3` and `point-pair-v3-v4` leaf
modules already listed in `docs/agent-status.md`; if it does not, defer further
HDR escalation until scene-input parity is understood. Pair-only automatic
preparation/current-view admission remains a separate open cost gate, not a
substitute for this HDR isolation.

## UI Fix And Next Gate

Frozen05ea fieldset expanded over settings because intrinsic minimum width
overrode max-width. Followup adds min-width0/explicit responsive420px/wrapping
pre text/z8 below settings z12. Browser UI-only fixture using exact updated
component measured420px at viewport1577, no horizontal overflow; overlying
settings button clicked successfully. No GPU/game starts in that fixture;
post-fix full GPU captures not repeated.

Observed Earth mono HDR gate POSITIVE at05ea, not universal default admission.
Rocket pad (406.389 m, serial5208) also PASS under the same provisional budget
at1097×570; ascent with smoke FAIL on both relief inputs (serials5769/11670).
Next missing release gates remain useful-view cost admission (especially
sky-heavy inside-shell), scoped ordinary policy with safe history publication,
and Rocket ascent HDR isolation per the section above—not another unchanged05ea
Earth capture, old ground C/R/C, or a repeat pad HDR capture. Public runtime
stays3745; candidate is working-branch only.
