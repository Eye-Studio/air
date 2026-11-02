# Screen LOD Planning In The Existing Worker

## Implementation

`createPlanetMeshScenePort` now exposes `plan(request,{signal})` in addition to
`cook`. Both use the SAME lazy worker, single in-flight slot, source IDs and
resident transferred snapshot. No second planner worker, pool or independent
source publication path was added. A plan-only view change references the
resident source instead of transferring the multi-megabyte tree again.

`env/browser/planet-mesh-scene-worker.mjs` handles `screen-plan` by preparing the
owned geographic source and calling the shared CPU `createPlanetScreenErrorPlan`.
The provider is cached for the same resident source and generation; installing
a new source invalidates it. Existing cook behavior remains unchanged.

Response validation binds the active request ID, source generation, radius,
grid, pixel budget, leaf budget and exact view key. Every assessment must be
finite/nonnegative/in budget and agree with the reported maximum. All GPU,
visibility and normal admission flags MUST remain false. This transport result
is not an admitted ray scene or GPU publication transaction.

Abort discards the answer but DRAINS the real synchronous worker calculation;
it does not claim physical cancellation or false idle. During drain both cook
and plan reject overlap. Disposal actually terminates the worker, rejects its
active job and ignores stale instance replies. Callers need a fresh snapshot
after worker retirement/failed source residency, not detached original bytes.
An explicit `!active` guard also ignores malformed unsolicited replies when idle.

## Actual Execution

`tools/planet-screen-plan-node-worker.mjs` is a tiny Node worker_threads host
shim that imports the ACTUAL browser worker body, not another planner copy.
`tools/check-screen-plan-worker.mjs` exercises it through the ACTUAL browser
scene port. Real authenticated authored packet32168675 assets are used.

First report: one worker, initial489-leaf/.74959787803px plan in2811.75ms;
cancelled repeated plan drains2313.18ms without publication. A changed outward
view then succeeds with69leaves/0pixels. Source ID stays1: six owned source
buffers transfer/detach once; the two following requests transfer ZERO buffers.
Host10ms timer executes352times with maximum observed gap17.89ms. Disposal
waits for actual thread exit and records one termination. These are Node host
responsiveness/ownership observations, NOT browser foreground FPS or GPU timing.

Raw report: `docs/evidence/screen-plan-worker-2026-11-03/node-worker.json`.
Final-code functional rerun after the idle guard also passes:2637.18ms first,
2223.74ms abort drain,333pulses/max20.66ms gap;1worker/1termination and identical
transfer/view results. `node-worker-final.json` preserves it separately; no
speedup claim between runs. Final3564tests:3506PASS,58skip,0fail in41.176s.
Browser-target ESM bundling of the actual worker succeeds,80486bytes/0warnings
including final source (the idle-message guard is in the host port). This is not
a complete application build or browser runtime acceptance.

Independent James implemented9VM tests using the actual worker body and shared
planner, including source transfer/residency, cook/plan exclusion, abort drain,
stale IDs/instances, disposal, malformed quality outputs, wrong/missing view
keys and recovery. Coordinator added an idle unsolicited-message regression.
The final focused port/worker suite is23/23. Agent is closed. No Cursor retry.

## Reproduce

```text
node --test tests/planet-mesh-screen-plan-port.test.mjs tests/planet-mesh-scene-port.test.mjs tests/planet-mesh-worker-port.test.mjs
node tools/check-screen-plan-worker.mjs ../single-point-cohorts-main NEW-report.json
npm test
```

The Node checker has a90s watchdog, waits for real worker exit, writes reports
exclusively and creates no visible terminal/server/browser/native application.
No acquisition/prebuild runs. Actual source bytes are transferred, not guessed
or replaced by a procedural terrain. The packet is authored, not captured13691c.

## Open Integration Gates

The existing `createBrowserPlanetMeshScene` cohort/residency facade does NOT yet
schedule this new planning operation or publish its results. Do not call the
plan-only primary-view cover a universal ray scene: shadow/reflection/physics
would still need canonical authority outside the admitted primary view.

The public game, default policies and RHI remain unchanged. Need moving-view
scheduling/cohort ownership, worker source/plan revision cancellation, actual
global selected geometry cook/joins and GPU quality/cost gates. Everest512budget
still fails. This does not fix published FPS, native parity or browser startup.
Original full game/world/native/water/VR/performance goal remains incomplete.
