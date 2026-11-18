# Rocket relief GPU attribution (offline, 2026-11-18)

Offline forensic only. Roots: `%TEMP%/rocket-packaged-world-data-run-{candidate,control}-2026-11-18T18-50`. See `docs/rocket-packaged-world-data-ab.md`. No GPU/browser/code edits this pass.

## Findings (observed)

1. **Largest GPU pass deltas need phase match.** Candidate final `steadyGpu` / `steady-progress.json` `sample.gpuFrame` = median **88.604672** / p95 **96.138** (n=120) with lit graph. Control `transition-progress.json` `wallMs` **125908** still preview-only: `sample.gpuFrame.median` **5.308416**. Do not treat that as a same-graph A/B.
2. **Shared early/preview state (comparable):** candidate `firstRealFrameMs` **9929**, `timeline.first_real_frame.gpuMedian` **6.160384**; control `first-real-frame.json` `gpuFrame.median` **6.88128**, `gpuPasses.pro-trace.median` **5.636096**. Control transition shared passes: `pro-trace` **4.25984**, `pro-output` **0.851968** (no atmo/direct keys).
3. **Candidate lit steady vs that preview control — new/large passes:** `gpuPasses.pro-atmosphere.median` **61.27616** (largest), `direct-tiled-light-transport.median` **20.840448**, then `pro-trace` **4.9152**. Cause of lit admission vs pair publish: **not isolated** (pair never activated).
4. **Retirement → admission timestamps (candidate `raw-diagnostics-transition-deadline.json`):** active `directCompose.finishedAt` **126480.8** → pair `trace.queuedAt` **126481**; after FG `specularExpand.finishedAt` **133486**, fairness starts pair `trace.startedAt` **133486.3** (`queueMs` **7005.3**, `preparationMs` **7953.5**). Trace `finishedAt` **141439.8**; next slot is active `specularLighting.state=preparing` `startedAt` **141551.4** while pair `directPrepare.state=queued` `queuedAt` **141551.4**. Console ends at `[WebGPU] compiling specularLighting` (no `ready`). Final `finalRelief.state=queued`, `waitingFor=active-image`; `finalReflections.base=compiling`; `verdict=core_ready_no_pair_activation`.
5. **Control partial:** `reliefSource.waitingFor=first-transmission-observation`, empty `preparation`; `fatal.json` `EADDRINUSE` **49243**. `meta.packageHashes.stageMeta.pipelinesHasAdmitOneBackground=false` vs candidate fairness path.

## `directPrepare` hold after pair trace (source)

In `rhi/webgpu-pro-pipelines.js`: `compileReflectionPasses` keeps a spanning `foregroundScope` (`foregroundPreparations`); `foregroundBlocked()` → background relief cannot `pump` unless `admitOneBackground` (fairness between FG leaves). `getReliefSourceStatus` sets `waitingFor:'active-image'` when `waitingOnForeground && foregroundPreparations.size` (`waitingOnForeground = foregroundBlocked() && !runningBackground && !fairnessArmed`). Pair leaves use `isBackground` / `fairnessClass:'relief'` when `bank.reliefSourceCapability !== activeBank…`. **Observed:** post-trace hold is FG `specularLighting` preparing, not an idle deadlock. **Inferred (not measured):** next fairness boundary after that leaf would be required before pair `directPrepare` starts.

### Telemetry: deadlock vs ongoing FG compile

| Signal | Ongoing FG (this run) | Deadlock (not observed) |
| --- | --- | --- |
| `preparation[].state` | active `specularLighting=preparing` | no `preparing`; pair leaf stuck `queued` |
| `reflections.base` | `compiling` | stuck with no stage progress |
| console | `compiling specularLighting` advances | silence / no `compiling`/`ready` |
| `compilerAdmission.snapshot()` | FG `running` (or recent) | `running:false`, `queued>0`, `fairnessArmed:false`, `waitingFor=active-image` sustained |

## Checks / gates

- Source fixture / same-origin world-data: PASS (prior A/B + candidate `assetProbes` sha `c1b04e59…`).
- Compile/Naga/visual/HDR/deploy: not run.
- Pair publish / phase-matched lit GPU A/B / control final summary: **OPEN**.
- Runtime gates unresolved: control port collision; candidate pair `directPrepare` never started; no second fairness admit after trace.

## Next bounded acceptance (one)

**Deterministic test (prefer):** extend `tests/compiler-admission.test.mjs` — after `admitOneBackground` settles a relief `trace` job while FG scope held, enqueue FG leaf then relief `directPrepare`; assert `directPrepare` stays queued until a *second* `admitOneBackground` after FG leaf settles (mirrors observed 141551.4 collision). Optional follow-up GPU: separate ports, wait until `specularLighting.state=ready` *or* pair `directPrepare.state=preparing`, then compare only matching `gpuPasses` keys.
