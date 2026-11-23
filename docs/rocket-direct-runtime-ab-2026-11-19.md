# Rocket Direct Lighting full-frame A/B

Isolated experimental Rocket RHI snapshot, Windows / Dawn / RTX 3060 Ti.
Only the Direct LOCAL shader changes between arms; Specular LOCAL stays
specialized in both. The test used a dry single-point-v3 pad fixture, fixed
512x320 render resolution, and two poses. No production registration.

| Arm | Submitted SHA-256 | WGSL bytes | Pipeline creation |
| --- | --- | ---: | ---: |
| Generic | `9c6cac31fde21e1eb47403bd1c2d729a667e94edc25eeac942ff934adf7c0790` | 87401 | 54.447 s |
| Method 3 | `b6ffbda08f357e581a5b09e8d4d99f5b12cecde54f8ecf89ac5075ee0720ad7b` | 77449 | 4.721 s |

These are observed same-run API walls, candidate first; driver cache was
not controlled. This is a different pair from the earlier compile-only
experiment. The generic source was captured at the shader descriptor
boundary after the offline source pin rejected it. Both measured modules
were hashed at the actual pipeline boundary.

| Pose | Generic median / p95 | Candidate median / p95 | Ratios |
| --- | ---: | ---: | ---: |
| Ground | 8.585 / 8.716 ms | 8.520 / 8.651 ms | 0.9924 / 0.9925 |
| Horizon | 5.571 / 9.503 ms | 5.702 / 9.503 ms | 1.0235 / 1.0000 |

ABBAAB, 84 timestamps per arm and pose; both ratios passed the 1.05 gate
without waivers. HDR matched exactly in both poses with zero failed RGB
components. Controlled display matched and both arms registered 3432 shadow
pixels. Owner exited 0 after 168.878 s.

Local retained artifacts: `probe-output-live-pins/probe/` under the isolated
Rocket Direct frame snapshot. SHA-256:

- `method3-pair-report.json`: `24e8599fe905fb6fa6335fb409e63c204852c78171acc081c013729441934ead`
- `compilation-timeline.ndjson`: `8afa4c3b10376c069f88850aaebce2de28a83302070034bcdf1ba08fef1374bf`

Next: integrate the specialization only under verified method-3 ownership
and validate normal browser startup, method switching and full-scene FPS.
This result is not browser or native parity, point-pair coverage, cold-cache
proof, or a fix for general Rocket/Earth frame-rate reports.

## Local Chrome QA

Opt-in with `rocketDirectMethod3=1`, analytic shadows, Ray, 788x559 internal.
Build `app.880c56029c.js`: Direct Lighting 5.244 s at startup.
On analytic-to-hard while glass compilation held the queue, the last
completed frame stayed visible and the real-scene counter stayed at 62.
On return to analytic before generic completion the counter advanced to
75 and skipped presentations stopped accumulating (40 total). No errors
were reported in that sequence. Earlier build `app.be89eaebf6.js` failed
the transition with an unfinished view; do not use its results as acceptance.

43 focused CPU tests passed after propagating the effective submission to
history and diagnostics. Generic hard-shadow completion and resumed real
frames, multi-ray transition, matched browser control and release gates
are still open. No production rollout.

The subsequent keep-playing build `app.e5180c69af.js` restored the real
progressive preview before Direct was ready. Direct Lighting took 5.226 s.
Switching analytic to hard while glass was preparing advanced real scene
submissions from 68 to 81 with zero skipped frames and no console errors.
The previous coherent analytic bank remains usable until the generic
pipeline is ready. This observation does not establish hard-mode
publication, matched browser startup/FPS, or default admission.
65 targeted CPU tests passed, including preview, relief, cloud, and
first canonical frame ordering.

## Queue And Bank Ownership

The Chrome run continued to 550 real scene submissions with zero skips
and no console errors. The requested point-pair relief bank was still
preparing. Its Glass Lighting pipeline took 223.353 s before Glass Solar
Lighting began. Earlier, the base-bank reflection passes took 135.040 s
(Specular Lighting) and 74.952 s (Specular Solar Lighting). These measured
driver/API intervals do not establish a clean cache or foreground FPS.

The source audit at `c73108250` found the explicit shadow switch enqueued
as background, behind other admitted work. It also found that the Direct
specialization state can outlive a relief bank change. Correct ownership
must bind sources, handles, and late completions to their bank. User-driven
fallback should get the next available compiler slot, without preempting
an active driver call. Glass reuse requires identical WGSL and descriptors;
matching resource layout alone is insufficient.

The full QA CPU suite at `c73108250` passed 3669 with 58 skips and no
failures. The queue/ownership changes and actual alternate-mode publication
remain open; the experiment is not enabled by default or deployed.

### Verified Chrome Shadow Handover

Build `app.6170c00c00.js` (QA engine `d1aab7bcd` plus serialized
diagnostics, `fd8cd33a3`) completed Direct Lighting in 5.069 s. The actual
RHI publication events showed analytic 3 ready, hard 0 requested with
effective 3 while generic compiled, then effective 0 ready. Multi-ray 2
and analytic 3 subsequently published with the matching requested value.
At the end of that sequence: 242 real scene frames, zero skips and zero
console errors. This does not measure whole-scene startup or clean-cache
latency. Cross-bank live publication, a matched flag-off control, and
release acceptance remain open.

### Opt-in relief bank readiness vs admitted demand

Cause: `requiredCloudPasses` unions `Object.keys(activeBank.compilePromises)`,
so a pending irrelevant pass on the old bank could force the same leaf onto a
Rocket relief target before publication. Under `rocketDirectMethod3`, relief
preparation/readiness now uses `rocketReliefAdmittedDemandPasses`: core order,
cooperative cloud atmosphere when enabled, transmission `requestedBy` glass,
and already-published `activeBank.pipelines` only. Cloud upgrades and
non-Rocket scenes keep the historical compilePromises union unchanged.
Defaults and flag wiring are unchanged (`rocketDirectMethod3` remains opt-in).

CPU adversarial coverage (deferred compiler admission + browser admission
helpers): pending irrelevant pass does not block; simultaneous glass +
atmosphereClouds demand growth still blocks until both exist; late irrelevant
completion widens demand only after it lands in pipelines;
cancellation/incomplete glass cannot falsely publish. Combined with f083
after-await readmit invalidation (hard switch / bank / epoch). Not live GPU,
browser Chrome handover, matched flag-off, or release acceptance. No deploy.

### Post-commit method3 bank resume (CPU)

Cause: `ensureReliefBank` builds Direct on the inactive target without
owner specialize/adopt; relief `commit()` cleared method3 ownership and
swapped that prebuilt generic in with no re-admit path.

CPU fix in `rhi/webgpu-pro-pipelines.js`: after commit, keep the target
bank's coherent generic Direct authoritative while a candidate is pending;
`ensureMethod3ReadmitForActiveBank` re-admits specialized method3 only when
the new active bank is still ordinary-dry eligible and the method is exact
3; readmit builds the Direct LOCAL leaf from the same transport-graph file
as `compilePass` (not `buildRayPassWGSL('directLighting')`); readmit/lazy
completions self-reject on old-bank, superseded epoch, or cancelled work.
After awaited GPU compilation, publication rechecks exact method 3, active
bank object/revision, and cancellation; `finally` clears only that job's
own promise. Ineligible banks (including point-pair) stay generic-only by
policy. No global default, ABI, quality, browser, or deployment change.

Focused CPU coverage: real `EngineWebGPUProPipelines` factory via
`tests/helpers/pro-real-source-session.mjs` with deferred fake-device
compile, real `prepareReliefSourceCapability` commit, and real
`publishDirectLocalShadowMethod` during await (positive method3 publish +
hard-switch reject) in `tests/rocket-direct-browser-admission.test.mjs`.
Ownership-only after-await would still pass the hard switch; the hardened
`rocketDirectMethod3ReadmitMayPublishAfterAwait` rejects it. Compiler-
admission and browser-admission CPU suites remain the non-GPU check surface.

Open actual browser gates (not closed by CPU green):

- Matched Chrome `rocketDirectMethod3=0` vs `=1` startup (same host/scene)
- Live relief-bank switch with flag-on: confirm new-bank generic hold, then
  eligible readmit publication (or documented generic-only on ineligible
  banks) with zero console/GPU errors

## Opt-in same-frame QA Rocket receipt

Bounded CPU instrumentation only. Default remains off; no quality, admission,
or GPU-work change. Production app arms it only on loopback with exact
`qaRocketFrameReceipt=1` (`shouldUseQaRocketFrameReceipt` →
`presentFrame({ qaRocketFrameReceipt: true })`). Presenter one-shot arms RHI
before `beginFrame`; RHI status reads and frozen boundary allocation run only
after that arm. Off path performs zero diagnostics status reads.

On a successful presenter `endFrame`, a generated/skipped/no-scene packet may
carry `packet.render.qaRocketFrameReceipt`. Held frames intentionally leave it
`null` after discarding the boundary snapshot. Throw paths leave no receipt
(entry clears any prior receipt to `null` without allocating a default-off
object).

Browser Settings/System diagnostics (`captureSceneDiagnostics`) expose that
exact top-level capture field `qaRocketFrameReceipt` only when the same
loopback opt-in is active: one retained latest scalar from the last successful
`presentFrame` (held writes `null`), cleared to `null` on present failure and
on scene close/menu teardown. Default-off omits the field entirely (no status
reads, no per-frame object, no export key). The receipt records:

- `presentationKind`: `generated` | `skipped` | `no-scene` (held → no object)
- `commandSubmitted` / `gpuComplete: false` — submit is not GPU completion
- Consumed relief `publication` generation (scalar owned ID) + `current`
  schema/state from the same `beginFrame` that ran `consumeReliefPublication`
- Direct `method3` source / requested / effective / pending|ready from the
  same-frame `publishDirectLocalShadowMethod` return (not a later cached
  `getDirectLocalMethod3Status` read after an unrelated relief commit)
- Transmission / transmissionObservation / reflections / core readiness when
  the RHI boundary snapshot provides them

RHI exposes `getReliefSourceStatus().publication`, one-shot
`armQaRocketFrameReceipt()` / `takeQaRocketFrameBoundaryReceipt()`, and
`captureQaRocketFrameBoundaryIfEnabled` (gate-before-read helper). Focused CPU
coverage: `tests/rocket-direct-presenter-hold.test.mjs` (spies off = zero
reads; frozen generation survives later status mutation; mocked submit; no
receipt on hold; reused-packet throw clears stale receipt; capture-field
extract/lifecycle + app retention wiring). Open: matched browser
startup↔terrain-transition correlation, GPU / visual / FPS acceptance.
Assembly/Naga success is not that gate.

## Nominal dry Rocket Glass Lighting demand (223.353 s record)

Retained admission wall from the Chrome queue run above: point-pair relief bank
preparation recorded Glass Lighting at **223.353 s** before Glass Solar Lighting;
base-bank secondary reflections were separate (Specular Lighting 135.040 s,
Specular Solar Lighting 74.952 s). That leaf is `glassLighting` in the glass
transport family (`PRO_RENDER_REFLECTION_ORDER` leads with `glass`;
`compilePass('glass')` fans out prepare/expand/lighting/solar/compose).

Primary transmission owner (not secondary materials):

- `env/browser/app.js` always builds `orbitalRing` for earth/rocket (not lab/forest),
  then sets `primaryTransmission: Boolean(orbitalRing) || waterBodies…`. Nominal
  dry Rocket has no water; the ring capability alone admits transmission *capability*.
- Owner pin `9caadf0a` (was `47d95ae54`): dry mono Rocket reuses existing
  `shouldUseLazyPrimaryTransmission` (same Earth path). Orbital topology and WGSL
  stay; `compileReflectionPasses` skips `glass` until `requestTransmission`
  (`primary-view-demand` / observer). `lazyPrimaryTransmission=0` restores eager.
  Loopback `framePerf=1&lazyPrimaryTransmission=1` still admits other scenes.
- Secondary specular/glossy do not enqueue `glassLighting`; they are sibling
  reflection families. Specular timings on the base bank are not the glass demand
  owner.

Does lazy Rocket + method3 relief avoid the 223 s wall?

- **Policy (CPU helper + owner fixture; not live browser):** dry launchpad keeps
  glass out of reflection warmup and out of `rocketReliefAdmittedDemandPasses`
  until `transmissionRequestedBy` or published `pipelines.glass`. Negative
  observation does not request glass; view demand latches one prepare; real-frame
  `publishTransmission(true)` publishes. Covered by
  `tests/lazy-transmission-pipelines.test.mjs` (working transmission owner
  fixture) plus Rocket relief-demand helpers in
  `tests/rocket-direct-browser-admission.test.mjs`. Not a measured 223 s avoid.
- **Still true for method3-only narrowing:** pending `compilePromises` never invent
  glass on a new bank without request/publish (retained from `47d95ae54`).
- Water / stereo / compare / precision QA stay eager; Lake/Lab/Orbit defaults
  unchanged.

CPU pins: `tests/compiler-admission.test.mjs`,
`tests/lazy-transmission-pipelines.test.mjs` (Rocket-like lazy warmup/draw),
`tests/rocket-direct-browser-admission.test.mjs` (relief demand + method3 bank).
Parent must refresh `tests/lazy-transmission-policy.test.mjs` (still pins old
Rocket eager). Open runtime gates: cold-browser A/B below; GPU/visual/FPS;
native parity. Assembly/Naga success is not that gate.

### Next cold-browser A/B (exact)

Same host/build, dry Rocket, Ray, fixed internal resolution, cold shader cache:

1. **A (control):** `?scene=rocket&lazyPrimaryTransmission=0` — expect Glass
   Lighting family during early reflection compile (historical ~223 s class wall
   when pair bank prepares glass).
2. **B (candidate):** `?scene=rocket` (default lazy) — launchpad/down view:
   no `glassLighting` compile while specular/core ready; negative observer
   telemetry; temporary opaque transmissionFallback.
3. Same B owner: move camera so orbital ring is in primary view — expect
   `primary-view-demand` → glass prepare/publish; no scene restart.
4. Optional: `rocketDirectMethod3=1` on B — relief bank single↔pair swaps must
   not compile glass before demand; after demand, swaps retain glass.

Record console compile lines, transmission status, errors[], menu exit. Not FPS.

## Browser rocket pad contact observation (CPU)

Video-game shared flight snapshot now carries optional accepted primary-vehicle
`padContactTouching` derived only from Jolt `solved.touching` in
`engine/physics/rocket-pad-contacts.mjs`, never from throttle or altitude.

| Value | Meaning |
| --- | --- |
| `null` | Unknown / off finite pad volume (Jolt bypass; no f32 round-trip) |
| `false` | In-volume solved step with no contact listener event |
| `true` | In-volume solved step with Added/Persisted contact |

`resolve` still returns `null` for off-volume. In-volume separation returns
`{touching:false}` without correction vectors. Contact returns
`{touching:true,displacement,deltaVelocity}`. Flight runtime applies correction
only when not null/false; legacy `{displacement,deltaVelocity}` packets still
apply and count as contact. Observation updates only on committed 120Hz ticks
inside `propagate` for `id==='vehicle'`; control-only advances, ignition/refill/
separate publish paths, and detached resolves do not change it.

`confirmedPadSeparation` latches once per mission on contiguous accepted
`padContactTouching` **true → false** across fixed steps (including multi-tick
`advance`). `null`/off-volume never arms the edge; initial false alone does not.
`EngineRocketWorld.hasConfirmedPadSeparation()` exposes that latch.

### Opt-in loopback QA ascent glass prefetch (pad-separation predicate)

Loopback `qaRocketAscentGlassPrefetch=1` + lazy Rocket only (default unchanged).
After core ready + real scene, when `rocketAscent===true` (confirmed pad
separation) and transmission still `unrequested`, RHI calls existing
`requestTransmission('ascent-prefetch')` fire-and-forget; owner dedupes; first
positive `requestedBy` wins (including `primary-view-demand`). No await; no
scene cleanup change. Flag-off path identical to prior lazy Rocket.

Focused CPU (not live Chrome/GPU/visual/FPS):
`node --test tests/rocket-flight-runtime.test.mjs tests/lazy-transmission-policy.test.mjs tests/lazy-transmission-pipelines.test.mjs`.
Open: browser/native visual liftoff gating, GPU pipeline creation / Glass wall,
matched flag-off, release acceptance. CPU green ≠ GPU or visual proof.

### Independent exact 3754b8a0f real Jolt pad-contact gate

Worktree had no local `node_modules/jolt-physics`. Gate used existing
`jolt-physics@1.1.0` from `D:/AirImClean/node_modules` (realpath junction to
`C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/node_modules/jolt-physics`);
temporary worktree junction only for resolution, then removed. No npm install,
no AirImClean writes, no browser/GPU/build/CI.

One focused run (Node v24.22.1):

```text
node --test tests/rocket-contact-world.test.mjs \
  tests/rocket-flight-runtime.test.mjs \
  tests/rocket-flight-session.test.mjs
```

Result: **30 pass / 0 fail / 0 skip**, `duration_ms 311.4607`, exit 0.

Solved false vs unknown (real WASM pad resolve + runtime observation):

- `null` unknown: off-volume / Jolt bypass (high Z=50 case; no f32 round-trip)
- `{touching:false}` solved separation: in-volume hover clear of floor (Y=1.6)
- `{touching:true}` + finite `displacement`/`deltaVelocity`: rest contact on pad
- Runtime `padContactTouching` mirrors that triad; separation leaves vehicle
  state uncorrected; unknown after off-volume tick

Correction invariants checked:

- Apply `apply_contact_correction` only when touching is true (or legacy packet)
- `false` and `null` observe-only; no correction vectors consumed
- Invalid finite vector3 poisons before publishing a new observation
- Observation updates only on committed 120Hz propagate ticks for `id==='vehicle'`
- Contact-world tolerances retained: rest clearance `[-2e-3, 5e-2]` m,
  rest `|vy|<0.5`, free-flight `1e-4`, tipped penetration `>=-3e-3` m

Exact failures: none in this suite. Unresolved runtime gates:
browser/native visual liftoff / Glass Lighting wall, matched flag-off GPU,
release acceptance; session suite is CPU timing/control only (no live
Chrome/native Jolt game). Prefetch wiring is opt-in QA CPU-pinned above;
not live visual/perf proof.
