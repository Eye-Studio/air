# Progressive Rocket Pair-Capable Startup

PAIR PREFERENCE REJECTED after the canonical actor fallback gate below. Only
early specialized Rocket preview is selected for release. Do not activate the
root's dormant preferPointPair option from the first successful preview alone.

## Product Change

`env/browser/app.js::shouldUseProgressiveCore` now admits ordinary Rocket Earth
alongside existing Earth preview. Precision controls and `progressiveCore=0`
retain blocking behavior; other scene defaults are unchanged. The attempted
`preferPointPair = Boolean(rocketMission) && progressiveCore` caller was removed
by root249d392cb/selectede0dab0cef after fallback cost failed. The optional policy
API remains a root-only inactive candidate; selected policy addition was reverted
by e93b4ffb6. The failed candidate itself had no independent admission:
existing dry-Earth/global/ordinary guards, exact opt-outs and private QA override
precedence still apply. Valid point3/4 selects point-pair-v3-v4/point-pair;
missing, malformed, coarse/regional and non-Rocket paths keep existing policies.

The existing pair bank can render actor schema3 then camera schema4. Packet and
frame upload still use the actual32/64word ABI, unchanged terrain/physics/data.
No new shader equation, geometry reduction or quality switch is introduced.
The first submitted preview starts background canonical compilation; final
publication remains at a real frame boundary. Reflection/lighting completion
is still reported separately, never silently called ready from a preview.

## Actual GPU Qualification

Root QA `AIR_ROCKET_PAIR_BOOTSTRAP=1` explicitly executes this configuration in
the selected production RHI, not mocked pipelines. Actor-v3/32words draws a
captured preview with actual Rocket mesh. Then the normal prepared transaction
commits actual camera-v4/64words without changing source demand. During8231
paced serial-fenced frames source remains pair/unrequested, never requests
single-point or a second bank. Final core/base reflections are ready.

RTX3060Ti/D3D12 owner12144 exited0 in301.068s; no GPU errors/texture warnings.
From RHI creation request: first captured visible frame8963.801ms, canonical
core ready143228.129ms, full core/base reflections294001.513ms. Asset/terrain
fixture setup before creation is excluded. This is not browser end-to-end load
time, a controlled cold-cache speedup or proof of another device's latency.
Preview PNG was inspected: Rocket, surface and nearby props visible; sky lacks
final atmosphere while pending, as expected. All three fully ready view RGBA
readbacks equal the independent initial-pair UI-lighting capture EXACTLY.

Final GPU ground/horizon/sky medians5.832704/11.993088/2.883584ms, P95
6.356992/12.648448/3.473408ms;12warmup+28measured per view, zero measured
buffer/texture allocations or image uploads. These sequential measurements
under external user-tab load do not prove a steady-state performance gain.
No claim of100FPS or the user's3FPS fix follows. Final executed shader graph is
the existing pair graph; preview adds one compiled pipeline, not a final pass.

Only ONE Direct/Specular/Solar compilation appears:99.528/106.127/38.770s.
Cache15entries/0hits/15misses/pending0 vs the earlier ordinary migration's
23entries/5hits/23misses. This proves removal of the second-bank compilation
sequence in this scenario. Heavy individual pipeline operations remain OPEN;
do not claim all shaders compile quickly or infer isolated compiler CPU cost.

## Evidence And Tests

### Canonical Actor Gate And Accepted Preview

Owner1980 completed0 in299.582s. Delayed camera publication kept actor-v3 with
32words through full canonical lighting/reflections, then captured40frames.
Its final actor image equals the actual specialized single-v3 reference byte
for byte, but median/P95 are12.845056/13.172736ms vs6.619136/8.192000ms in the
retained specialized control. This separate sequential comparison does not
isolate every clock/contention cause; nevertheless the5% gate FAILS by a large
margin. Do not waive it, round it away or silently enable the preference.
Source gates currently restrict pointSampleFusion/globalSupportStep to single
point banks, a plausible reason for lost fast paths, not hardware-trace proof.
Do not simply remove the capability guard: `fuseSinglePointTraceSample` requires
the pinned single-v3/no-camera specialization marker and rejects camera branches.
A compatible pair fast path needs a separately validated transform, not a flag.

The selected product change therefore keeps ordinary adaptive source selection
UNCHANGED and enables only Rocket's existing progressive-preview route. Actual
single-v3 owner25680 completed0 in19.687s, including cleanup. First visible
Rocket frame7077.415ms from RHI creation (preloaded fixture setup excluded),
core still compiling, no requested source upgrade. Real rigid-on/off changes
6808pixels; both lossless images inspected/preserved. No GPU warnings/errors,
cache4entries/pending0 at retirement. This is first-frame functionality, not
canonical quality or ordinary-browser/end-to-end/cold-cache/FPS acceptance.

Both controls: `docs/evidence/rocket-bootstrap-fallback-20261111/capture.json.gz`,
560237bytes/SHA256 `20aee9cdd8ebf020512efe4146b20926a63f47ea3565825d8c9e989028efce13`.
Two actual owners,73raw files/169source identities, four pinned parent archives.
`tests/rocket-bootstrap-fallback-capture.test.mjs` explicitly preserves the
FAILED performance gate, exact images, word ABI, real preview witness and cleanup.

`docs/evidence/rocket-pair-bootstrap-20261111/capture.json.gz`:637391bytes,
SHA256 `a25ad0de013494a0154827c1522cbe456ecbd0c6354a05192815037c8249698d`.
Forty-two raw files and169source identities, three explicitly authenticated
parent-CAS archives. Actor packet keeps the earlier lossless five-word prefix
patch and original complete-byte SHA. No network fetch is used by receipt tests.
`tests/helpers/rocket-evidence-cas.mjs` centralizes bounded parent authentication,
blob hash checks and derived packet decoding for new receipts.

`validateRocketPairBootstrapCapture` requires real preview, both point-frame
sizes, unchanged source demand across commit/all loading frames, final readiness
and all final full-frame view checks. Static-pair/migration admission cannot
substitute for bootstrap. Capture tests verify real owner/readbacks/169sources,
single compile per expensive leaf,15entry cache, exact final parity and negative
ABI/readiness/source/timing cases. Policy/preview-focused35testsPASS. Independent
Codex Ramanujan authored preference+7tests only, reviewed and closed; no Cursor
retry because its existing paid-provider breaker remains closed.

Superseded candidate0282763a0 passed3637tests/build153.4s but was NOT published.
Accepted preview-only selected source is
`e0dab0cefe1661d4f7b7382e7f2c0a26b7cbeccc`: full selected suite3630total/
3573pass/57environment skips/0fail in57.534s. Clean build154.6sPASS,
app.2cb82a5d23.js; delivery recorded separately.
Ordinary interactive browser, native/mobile/XR parity and original3FPS remain
OPEN. User tabs were not controlled; no Browser Use or policy bypass occurred.
