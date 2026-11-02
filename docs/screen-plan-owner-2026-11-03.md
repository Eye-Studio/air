# Screen Planning In The Shared Scene Owner

## Implementation And Invariants

`createPlanetMeshSceneResidency` accepts an OPTIONAL asynchronous `plan` port.
New `requestPlan`, `getPlan`, `getPlanStatus` and `retryPlan` methods share its
existing CPU `running` slot, source snapshot cache, source lease and drain path.
`createBrowserPlanetMeshScene` wires this port to the SAME `port.plan` worker
used by mesh cook/cohort work. There is no independent planner worker or owner.

Planning requests are restricted to the CURRENT accepted scene source/radius.
At most one current mesh demand and one latest view metadata record are pending;
only one snapshot/cook/plan actually runs. Mesh/source work has priority. A/B/C
view changes abort/discard A, replace pending B with C, then drain A before C.
Existing mesh preparation is not cancelled just to plan a new view.

`snapshotPlanetScreenViews` is the shared pure validation/snapshot operation used
by both planner and scene owner. Own-data array entries and view coordinates
are validated; metadata is deeply frozen before asynchronous work. No terrain
samples are copied on ordinary view-only request. Same-field late snapshots can
populate the cache for the latest view, avoiding another multi-megabyte copy.

Plans retain the source scene generation while separate view revisions change.
Only the CURRENT view/source generation is returned by `getPlan`; no stale plan
is served after view change, source change or source lease acquisition. Errors
remain explicit until `retryPlan`; even falsy rejections0/null/undefined are
failures, not successful idle states. Explicit retry recaptures a fresh source
after worker/source residency might have failed.

Planning cannot call GPU prepare, commit or invalidate the existing complete
same-source cover. `publish` still operates only on actual cooked scenes and
the original idle-boundary transactions. Source leases retire planning, drain
the one worker, clear transferred snapshot state and preserve cohort adoption/
rollback policy. Disposal aborts/drains the shared owner; the browser facade
terminates its worker first. All three plan admission flags remain FALSE.

## Executed Evidence

`tools/check-screen-plan-owner.mjs` runs the actual browser facade, shared scene
owner and browser worker body through Node worker_threads on authenticated
authored32168675 terrain. Its RHI is EXPLICITLY a synthetic transaction recorder,
not WebGPU. The initial coarse six-face scene is NOT quality-admitted geometry.

Recorded sequence is cook, planA, planC; B never posts. One worker, first six
source buffers transferred once; both view-only requests transfer zero. Latest
outward C has69leaves/0pixels. The initial synthetic-RHI active generation stays
`planet-mesh-1`, with EXACTLY one prepare/commit for the initial scene and NONE
for plans. Source lease acquisition clears the old plan; while leased a planning
request returnsfalse. After release the owner deliberately recaptures a new
source snapshot/sourceID and restores489leaf/.74959787803px inward planning.
One actual worker termination is awaited. No GPU timing/FPS or image claim.

Raw: `docs/evidence/screen-plan-owner-2026-11-03/node-owner.json`.

Independent Goodall implemented18fake-port cases and reviewed the owner. Coverage
includes coalescing, serialization, frozen views, late snapshot reuse, source/
lease retirement, falsy failures/retry, all certification flags, stale failures,
dispose during snapshot/work, and absence of planning-triggered GPU calls.
Coordinator added shared array-getter/deep-copy regression.37focusedPASS;
full3583tests:3525PASS,58skip,0fail in42.542s. Agent closed. No paid Cursor retry.

## Reproduce

```text
node --test tests/planet-mesh-scene-planning.test.mjs tests/planet-screen-error-visible.test.mjs tests/planet-relief-cohorts.test.mjs
node tools/check-screen-plan-owner.mjs ../single-point-cohorts-main NEW-report.json
npm test
```

The Node checker uses the existing real worker shim, exclusive report creation,
a90s watchdog and waits for actual worker exits. No data acquisition, visible
terminal/server/browser/native application or build was started. Source fields,
worker math and scene policy remain shared, not copied into a tool-only engine.

## Still Open

The browser facade can now schedule/own the current view plan, but the GAME VIEW
LOOP DOES NOT request it by default and no new plan replaces GPU geometry yet.
Exact-view ownership is not a proven spatial/temporal reuse region or hysteresis.
Continuous camera motion can keep superseding plans; canonical rendering must
remain available rather than serving an unvalidated old-view plan.

Need selected global geometry cooking/joins and a PRIMARY-ONLY GPU consumer with
complete canonical fallback. Do not feed this view-specific cover into universal
shadow/reflection/physics ray queries. Everest512budget, GPU visibility/root/
normal agreement, actual browser/native runtime and matched full-frame image/
cost gates remain open. No default selection, public deploy or FPS fix is claimed.
The original full game/world/native/water/VR/performance goal remains active.
