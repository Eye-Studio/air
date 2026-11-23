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
  dry Rocket has no water; the ring capability alone admits glass.
- `shouldUseLazyPrimaryTransmission` is false when `rocketMission` is true, so
  glass is not deferred. `rhi/webgpu.js` calls `ensureReflectionPasses()` on
  create; with `primaryTransmission`, `reflectionPassOrder` keeps `glass`.
- Secondary specular/glossy do not enqueue `glassLighting`; they are sibling
  reflection families. Specular timings on the base bank are not the glass demand
  owner.

Does published `47d95ae54` avoid the cost?

- **No** for nominal dry Rocket base admission: method3 relief narrowing
  (`rocketReliefAdmittedDemandPasses`) does not clear orbitalRing-driven
  `primaryTransmission` or Rocket's eager reflection glass path.
- **Yes, only** for the opt-in method3 relief-bank widening bug: pending
  `activeBank.compilePromises` no longer force `glass` onto a new relief target
  unless `transmissionRequestedBy` or already-published `activeBank.pipelines`
  include it. That can avoid a *duplicate* pair-bank glassLighting wall when
  glass was only in-flight on the old bank; it does not remove the first glass
  family compile when the ring capability is on.

CPU pin: `tests/compiler-admission.test.mjs` (real app/pipelines/manifest
source). Open runtime gates: matched browser Rocket cold-cache without glass
when ring topology is truly absent; GPU/visual/FPS; native parity.

## Offline pad relief timing receipt gate (fail-closed)

Helper: `tools/rocket-pad-relief-receipt.mjs`
(`evaluateRocketPadReliefReceipt` / file CLI). Focused CPU:
`node --test tests/rocket-pad-relief-receipt.test.mjs`. Offline consumer only;
no browser, GPU, CI, deploy, or new emitters.

Accepted timing requires **active point relief bank** and a **homogeneous
publication cohort** on `gpuTimingCorrelation.samples` — not HTTP 200,
`ok`/`coreReady`/`reflectionsFullyReady`, one HUD sample, or
`metrics.gpuFrame` alone.

Exact diagnostics fields used for rejection / inspection:

| Field path | Role |
| --- | --- |
| `metrics\|evidence\|ready.terrainResidency.planetCameraRelief.error` | Retained A-baseline: `Point relief host unavailable` → reject |
| `…planetCameraRelief.primaryPointActive` / `cameraPointActive` | Active installed point data (`relief-camera-residency` stats) |
| `…terrainResidency.reliefCurrent` / `reliefState` / `viewReliefSchema` | RHI bank capability (`regional-v1` ≠ point); point banks are `single-point-v3` \| `point-pair-v3-v4` |
| `metrics.gpuFrame.{count,median,p95}` | Aggregate ring only; insufficient alone; never merged into accepted times |
| `qaRocketFrameReceipt.relief.{publication,current,state,consumed}` | Opt-in **one** presentFrame boundary; not a sample cohort |
| `gpuTimingCorrelation.samples[].context.{reliefPublication,reliefCurrent,actualSceneDraw}` | Required closed window: positive homogeneous `reliefPublication`, point-bank `reliefCurrent`, `actualSceneDraw===true` |

Accepted reported `gpuFrame` median/p95/count come **only** from that same
`gpuTimingCorrelation.samples` window (`source:
gpuTimingCorrelation.samples`). Mixed publication/current, skipped draw,
stale `reliefPublication<=0`, or legacy rows missing the new fields fail
closed. Gate constant: `MISSING_PUBLICATION_COHORT_FIELD`.

Retained negative: `D:/Air-QA-Temp-20261120/rocket-qa-pad-browser-ab-2026-11-20T16-29-48-126Z/A-baseline-result.json`
must reject (`ok`/`httpStatus` 200 / ready true, but point host unavailable,
`primaryPointActive:false`, `reliefCurrent:regional-v1`). Evidence class:
source/offline receipt only — not compile, GPU, visual, or measured-FPS
acceptance.

## Opt-in GPU timing correlation isolate (existing producer)

Isolated from runtime-proven producer worktree
`C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl` only the
timer-slot submit-context + presenter correlation consumer. Live receipt:
`docs/rocket-gpu-context-live.md` (`correlation_live_ok_lit_no_slow_repro`,
ring 120/120 withContextCount=120). Source dirty unrelated work (forest
coverage, method3/local-shadow banks, compile tooling) was **not** copied.

Extended minimally on the existing slot-correlated producer (no new timer /
export): submit-time context now also stamps RHI
`getReliefSourceStatus().publication` as `reliefPublication` and
`actualSceneDraw` from the same `endFrame` boundary via
`resolveActualSceneDrawWitness` — true only for a completed canonical
scene draw in this encoder (`!skipSceneRender`, `isCoreReady`, and at
least one `drawView` / `overlayViews` entry). Explicitly excludes no-view
(synthetic post-only), progressive preview, hold/framegen skip, and abort
(abort never reaches the stamp). Not the prior `!skipSceneRender` alone
false-positive. Presenter owns those fields; async readback keeps the
stamped slot context (never a later live status).

QA tree surfaces:

- `rhi/webgpu.js`: `gpuTimingCorrelationRequested`,
  `snapshotGpuTimingSubmitContext` (+`reliefPublication`/`actualSceneDraw`),
  `resolveActualSceneDrawWitness`, opt-in `correlateSubmitContext` on
  `createGpuFrameTimer`, submit-time stamp at `afterSubmit`
- `env/browser/presenter.js`: correlation ring, owned submit context, URL
  `gpuTimingCorrelation=1` (unique) opt-in; default path allocates no ring
- `tools/rocket-pad-relief-receipt.mjs`: offline verifier over
  `gpuTimingCorrelation.samples`
- `tests/gpu-timing-correlation.test.mjs` /
  `tests/rocket-pad-relief-receipt.test.mjs`: focused CPU checks
  (homogeneous accept; mixed/stale/legacy reject; async snapshot preserve;
  witness excludes no-view/preview/hold)

Default path unchanged (no correlation allocation / no submit context stamp
unless `gpuTimingCorrelation=1`). Browser/GPU/build/deploy and matched A/B
remain OPEN / not run in this isolate.

### Atmosphere assembled-WGSL SHA-256 (QA submit ownership)

Concrete seam from offline `d335c6ba`: presenter `ownGpuTimingSubmitContext`
must allowlist any new digest field or the ring drops it. With presenter in
scope, opt-in `gpuTimingCorrelation=1` now records SHA-256 of the **exact
assembled atmosphere WGSL** passed to `pipelineCache.getCompute` /
`createShaderModule` (`passId==='atmosphere'` only).

- Capture in `rhi/webgpu-pro-pipelines.js` at the module/cache boundary;
  `crypto.subtle.digest('SHA-256')` is fire-and-forget (outside compile/render
  awaits). Default path (`qaAtmosphereAssembledWgslDigest` false) does nothing.
- Identity is bank-scoped; dispose/stop retires witnesses. Late digests never
  re-associate to a newer witness or another bank.
- Submit stamp (`rhi/webgpu.js`) binds that digest **only when** the same timed
  encoder's recorded pass labels include exact base `pro-atmosphere`
  (`resolveAtmosphereAssembledWgslSha256Submit` + `gpuTimer.encodedPassLabels`).
  Active-bank ready alone is **not** sufficient. Fail closed → `null` when
  labels absent, cloud substitute (`pro-atmosphereClouds`), aerial
  compare/field ambiguity, preview/disabled/no-view (no base key), or abort
  (stamp unreachable). Never substitute another bank's hash. Labeled assembled
  WGSL source — **not** GPU binary.
- Presenter preserves `atmosphereAssembledWgslSha256` through owned/frozen
  correlation context. Focused CPU:
  `tests/gpu-timing-correlation.test.mjs` (ownership, invalid→null, stale
  publication mutate-after-stamp, encoded-pass guard).

Open: live browser/GPU Rocket A/B with digest on both arms, visual/FPS, native
parity. Assembly/Naga ≠ GPU/visual.

## Isolated cohort QA stager (`tools/stage-rocket-cohort-qa.mjs`)

Isolated packaging helper only (reference pattern: TEMP
`rocket-prelude-stage-tools/rebuild-candidate-correlation.mjs`). Reuses
production `tools/build-info.mjs` (`createBuildInfo` / `readBuildRevision` /
`readUIAssetManifest`) and the same prelude/app/character/css algorithm as
`tools/build.mjs`. Resolves existing `esbuild` / `javascript-obfuscator` from
an explicit deps root (default forest candidate sandbox); no install.

Contract:

- Required `--source` + `--expected-revision` (clean git tree; full SHA or
  unique prefix). Refuses dirty source and refuses any `AIR_BUILD_REVISION`.
- New output only under `D:/Air-QA-Temp-20261120` (`rocket-cohort-qa-<rev9>-<stamp>/`);
  never deletes or overwrites an existing stage path.
- Readonly junctions for `assets` / `pkg` / `shaders` / `vendor` from the
  existing candidate dist
  `D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox/dist`.
  Asset input provenance is recorded separately from source/output bundle
  hashes in `stage-meta.json`.
- Reports source file SHA-256 and output bundle SHA-256; not browser, GPU,
  visual, FPS, production, or deploy acceptance.

One completed run (exit 0): clean `D:/AirCohortQA` exact
`b98663aa84fe8c7d155d571f634c3dbcf85fa13b` (dirty false); deps from forest
sandbox `node_modules` only (no install); assets junctioned from
`…/forest-wasm-built-candidate-a51ecd85/sandbox/dist` (asset build-info
revision `685c6c5070…`, scoped separately). Output:
`D:/Air-QA-Temp-20261120/rocket-cohort-qa-b98663aa8-2026-11-23T12-13-08-680Z`
(`stage-meta.json` + `dist/`). Output bundles: `prelude.a4b561a31a.js`
(`a4b561a31aad…`), `app.52e81e6668.js` (`52e81e6668bc…`),
`character.3ab67b6d17.js` (`3ab67b6d17e0…`), `styles.be87a848e6.css`
(`be87a848e690…`). No `AIR_BUILD_REVISION`. A prior incomplete stamp
`…T12-12-27-802Z` was left untouched (no delete). Open runtime gates
unchanged: matched browser Rocket startup, live relief-bank handover,
GPU/visual/FPS, native parity.
