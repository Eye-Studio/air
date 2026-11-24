# Imagery window boundary cancellation / local hysteresis

Date: 2026-11-23. Scope: CPU-host fix for stable-adjacent photographic
window request starvation. Not a browser/GPU/FPS acceptance run.

## Policy (shipped in this worktree)

1. `imageryWindowAt(lat, lon, zoom, previous?)` retains `previous` only when
   zoom/LOD matches and `imageryWindowCovers(previous.bounds, lat, lon)` is
   true (longitude wrap-safe). Outside coverage, LOD change, or missing
   previous → immediate fresh plan.
2. `createPlanetImagery().update` keeps a `stickyWindow` parent plan across
   frames; overview height and `dispose` clear it. Pending abort still fires
   on real key change (teleport / leave retention / overview).
3. Detail plans: `retainPlanetDetailPlan` / host `stickyDetail` keep a
   pending/installed WorldCover (or streamed/regional) plan for local jitter
   only while prior footprint still covers and parent/source/LOD match and the
   prior plan is usable (no refresh, failure, or partial/source switch that
   would block an improvement). Real move/zoom/provider/overview/dispose
   invalidate immediately; aborted jobs still cannot late-publish.
   Explicit `view.allowDetail===false` clears sticky detail immediately (pack
   fresh is null; retain must not keep prior) and cancels pending detail
   without late publication; re-enable plans/publishes fresh detail again.
   `fresh===null` alone is **not** treated as disable (temporary planner miss /
   source-unavailable paths may still retain a covering prior; no broad redesign).
4. No timer/sleep-based deferral: retention is geographic only.

## Boundary poses (z7)

Step = `180/128` = 1.40625°. Index flip at `lon = 0.703125°`.

| Pose | lat | lon | fresh key | sticky from west |
| --- | --- | --- | --- | --- |
| West edge | 23 | 0.703125 − 1e-4 | `…/7/127/47` | retained |
| East edge | 23 | 0.703125 + 1e-4 | `…/7/128/47` | retained (still covered) |
| Past west `lonMax` | 23 | west.lonMax + ε | eastward fresh | switches |

## CPU host checks

```text
node --test tests/imagery-window-boundary-cancellation.test.mjs
node --test tests/planet-imagery-window.test.mjs
```

| Case | Expected |
| --- | --- |
| Adjacent fresh keys differ; sticky retains while covered | PASS |
| Alternating edge poses settle one window; no camera-window abort | PASS |
| Leave retention aborts pending; no stale west publish; new key installs | PASS |
| Antimeridian coverage retain + leave | PASS |
| Abort/retry/dispose; overview clears sticky; no late publish | PASS |

## Gaps / open runtime gates

- No live browser, build, CI, deploy, or GPU visual run in this task.
- No measured frame-time / FPS (do **not** claim 3 FPS fixed).
- Nested fetch abort text may still be the generic DOM reason; job
  `pendingAbort` carries `Imagery camera window changed` on real moves.

## Independent CPU gate (93842266b, 2026-11-23)

Candidate: `93842266bcf95d95da337eb51ebeca6f88f48dcf` (message: Retain covering
parent imagery windows across boundary jitter). Parent
`7fe039f0d28f2c2f56667b5aa49f09bf188fde68`; `main`
(`fa4e4fa11aefb70ba3aeb8c0b49eb8c0bbff88c3`) is an ancestor. Worktree HEAD
detached at this exact commit. Touched sources: `planet-imagery-window.mjs`,
`env/browser/planet-imagery.mjs`, window tests, `website/docs/mechanisms.md`,
this doc. **Not** `detail-imagery-plan.mjs` / `detail-imagery-demand.mjs`.

Focused Node (no install/browser/build/CI):

```text
node --test tests/imagery-window-boundary-cancellation.test.mjs \
  tests/planet-imagery-window.test.mjs \
  tests/planet-imagery-view-host.test.mjs \
  tests/imagery-publication-errors.test.mjs \
  tests/detail-imagery-demand.test.mjs \
  tests/detail-imagery-plan.test.mjs
→ 48 pass / 0 fail / duration_ms 145.6616
```

| Suite | Result |
| --- | --- |
| boundary-cancellation (6) | PASS |
| planet-imagery-window (8) | PASS |
| planet-imagery-view-host (2) | PASS |
| imagery-publication-errors (11) | PASS |
| detail-imagery-demand (11) | PASS |
| detail-imagery-plan (10) | PASS |

```text
node --test tests/public-docs.test.mjs
→ FAIL ERR_MODULE_NOT_FOUND jsdom (node_modules absent). Env gate OPEN; no install.
```

## Public-docs source-link fix (2026-11-23)

`website/docs/mechanisms.md:121` dropped forbidden `../../docs/...` and
`../../engine/...` segments. Retained parent-window wording; kept only the
canonical repo-relative source link
[`engine/world/planet-imagery-window.mjs`](../engine/world/planet-imagery-window.mjs)
(no internal detail link; matches existing manual conventions). Validation in
`tools/build-public-docs.mjs` unchanged.

Shared `jsdom@26.1.0` at
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox/node_modules/jsdom`
(verified name/version). Same non-destructive junction as 7d74639e → that
sandbox `node_modules` (no install; shared dir untouched; junction removed
after). Not `NODE_PATH`.

```text
node --test tests/public-docs.test.mjs
→ 6 pass / 0 fail / duration_ms 445.6145
```

| Evidence class | Result |
| --- | --- |
| Source (manual link policy) | PASS after repo-relative engine link |
| Host Node / jsdom resolve | PASS (temporary junction) |
| Compile / GPU / visual / FPS | not run |
| Browser / build / CI / deploy | not run |

Planning / first-tile / out-of-coverage (CPU source+harness only): sticky feeds
`detailPack?.plan(parentPlan, view)`; demand/plan modules unchanged and still
PASS. Leave retention: abort `Imagery camera window changed`, aborted west job
publishes 0, new key installs with coverageMask 15; no west key in publishes.
Publication-errors first-regional-tile GPU/upload/compose/cancel still PASS.
Overview/dispose clear `stickyWindow`. Limits: not browser texture, GPU, image,
or FPS acceptance.

## Prepared-archive release build (0410cd3b, 2026-11-23)

Follow-up to ab78c41f (build not started: missing pkg / `node_modules` /
ETOPO / BMNG). Worktree HEAD detached at
`d4cb7e1912c1bd3241b1d5ad4ffefaca33b96c41`. Allowed edit: this doc only.
No main / shared archive / CI / browser / deploy / install / downloads.

Source archive (read-only verify):
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox/dist`.

| Pack | Manifest check |
| --- | --- |
| ETOPO `tiles-60s/manifest.json` | 433973 B, SHA `d226a282…da1b844`, status complete, 2592 tiles — matches `ETOPO60_PACK` |
| BMNG `tiles/manifest.json` | 42055 B, SHA `6a3081af…93800f`, v2 complete, 256 cols — matches `BMNG_PACK` |
| BMNG `tiles-lod/manifest.json` | 1735 B, SHA `6c8df016…cb07e7`, v3 complete, recipe `bmng-erp1-7-linear-area-jpeg90-v1` — matches `BMNG_PYRAMID` |
| `pkg/physics_wasm.{js,wasm}` | present (14066 / 58202 B) |

Staged into this worker only (tracked assets preserved; not whole `assets/`):

- copied `pkg/physics_wasm.js` + `pkg/physics_wasm_bg.wasm` from sandbox `pkg/`
- junction `node_modules` → sandbox `node_modules` (existing deps; no npm install)
- junctions `tiles-60s`, `tiles-lod`, `tiles` → matching `sandbox/dist/...` packs

Preflight in-worker: `assertWebRuntimeInputs`, `assertTerrainReleaseAssets`,
`verifyBmngReleasePack`, `verifyBmngPyramidPack` → PASS.

```text
node tools/build.mjs
→ exit 0, 45.7s; Reusing complete SHA-verified BMNG level pyramid
```

`dist/build-info.json` (no `AIR_BUILD_REVISION` override):

| Field | Value |
| --- | --- |
| revision | `d4cb7e1912c1bd3241b1d5ad4ffefaca33b96c41` |
| dirty | **true** (honest; worker local changes / staged prereqs / `.cursor/cli.json`) |
| builtAt | `2026-11-23T13:51:19.909Z` |
| prelude | `prelude.abe601e8b2.js` SHA256 `abe601e8b239e2031bb9e7ef6c39aa8380e00ea3922f455c514abe63b397be47` |
| app | `app.8a09568dac.js` SHA256 `8a09568dac8c151b0da8cf5401cdbcdacf1e41c511e28ba024c84cb49014aa00` |
| character | `character.9904a7bcc6.js` SHA256 `9904a7bcc6e11e09e98e2261c7e2d42cbe1844d89e1f776ebf6ade9ba260091e` |
| css | `styles.be87a848e6.css` SHA256 `be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917` |
| planetDetail | `planet-detail-worker.a5ff1d0fe8.js` SHA256 `a5ff1d0fe878127753311311ee706061e9e3903abf0cb8ef33c6c75ad98a1f0b` |

| Gate | Result |
| --- | --- |
| Release manifest / pack verify | PASS |
| `node tools/build.mjs` once | PASS (dirty retained) |
| Browser / GPU / visual / FPS | not run — OPEN |
| CI / deploy / install | not run |

## Detail planner CPU witness (2026-11-23)

Scope: extend evidence to the **actual** WorldCover/Sentinel detail planner
(`createPlanetDetailPack` + annual-v3 `preparation.json`), not another browser
pass. Historical repro of abort starvation recorded below; fix lands in the
retain-covering follow-up section.

### Real seam (keys discovered from planner; not mocked as the repro)

| Field | Value |
| --- | --- |
| Poses | lat `46.5`, height `3000`; west lon `9.0`, east lon `9.02` (flip ≈ `9.00879`) |
| Sticky NASA parent | `imagery-window/7/133/30` (same object across west↔east) |
| West detail key | `planet-detail-window/10/4300/989/imagery-window/7/133/30` |
| East detail key | `planet-detail-window/10/4301/989/imagery-window/7/133/30` |
| Provider / LOD | ESA WorldCover (Sentinel attribution), detail **LOD 10**; layers include `imagery/9/538/123` (+ `…/124`) |
| Fixture bytes | PNG integrity sha rewritten only for host load path; **plan keys are live planner output** |

### Historical guarded host + fixed hold classification (pre-fix)

1. Start west under gated parent/detail fetch; `pending=true`.
2. Jitter west↔east eight times → sticky parent unchanged, detail keys flip →
   abort reason `Imagery camera window changed`.
3. Fixed hold on west **while/after** pending, then drain gates →
   **starvation**: `activeKey=''`, `coverageMask=0`, publishes `0`, `pending=false`
   (aborted job settles; hold during pending does not re-arm a load).
4. One **post-settle** `update(hold)` + drain → installs exact west detail key,
   coverageMask 15, NASA parent + WorldCover detail publish. Confirms
   abort-starvation of the detail key, not permanent provider failure.

```text
node --test tests/imagery-detail-boundary-cancellation.test.mjs
→ 8 pass / 0 fail / duration_ms 94.7023
  (6 prior parent-window cases + 2 WorldCover detail-seam cases)
```

| Evidence class | Result |
| --- | --- |
| Source (sticky parent vs detail key) | PASS seam discovery |
| Host Node (guarded + hold) | detail-key starvation REPRO; recover on post-settle update |
| Compile / GPU / visual / FPS | not run — OPEN |
| Browser / build / CI / deploy | not run — OPEN |

## Retain covering detail window (fix, this worktree)

Sources: `engine/world/detail-imagery-plan.mjs` (`retainPlanetDetailPlan`,
`detailWindowCovers`, `detailPlanCoversView`), host sticky in
`env/browser/planet-imagery.mjs`, streamed/regional sticky clear on
provider/retry/dispose in `env/browser/streamed-detail-imagery.mjs`.

Expected after fix: west↔east LOD10 jitter under sticky NASA parent **does not**
abort; drain completes with `activeKey` = west detail key, coverageMask 15,
NASA + WorldCover publishes. Source/LOD/refresh/failure/partial/leave/dispose
regressions require immediate invalidation and no late stale publish.

## Independent CPU verification (78bad9f11, 2026-11-23)

Assigned revision: `78bad9f11` (already committed; no implementation in this
pass). Prior attempt timed out without a confirmed result; this run used a hard
Node test timeout so the suite cannot hang. Git CLI inspect of HEAD/ancestry was
**permission-denied** in this worker; evidence below is Node host only.

Focused (hard timeout; cannot hang past 5s per test):

```text
node --test --test-timeout=5000 tests/imagery-detail-boundary-cancellation.test.mjs
→ 9 pass / 0 fail / duration_ms 219.7149
```

| Case (WorldCover / retention) | Observed |
| --- | --- |
| Sticky NASA parent; fresh detail keys flip; `retainPlanetDetailPlan` covers east | PASS |
| LOD10 west↔east jitter: no `Imagery camera window changed`; drain → west `activeKey`, coverageMask 15; NASA + WorldCover publish | PASS |
| Source switch / LOD+1 / refresh / failed / partial → retain null | PASS |
| Leave footprint aborts pending; dispose → no late stale publish | PASS |
| Parent-window sticky / leave / antimeridian / overview (6 cases) | PASS |

Neighboring imagery (same 5s timeout; only after focused PASS):

```text
node --test --test-timeout=5000 \
  tests/planet-imagery-window.test.mjs \
  tests/planet-imagery-view-host.test.mjs \
  tests/imagery-publication-errors.test.mjs \
  tests/detail-imagery-demand.test.mjs \
  tests/detail-imagery-plan.test.mjs
→ 42 pass / 0 fail / duration_ms 155.6764
```

| Suite | Result |
| --- | --- |
| planet-imagery-window (8) | PASS |
| planet-imagery-view-host (2) | PASS |
| imagery-publication-errors (11) | PASS |
| detail-imagery-demand (11) | PASS |
| detail-imagery-plan (10) | PASS |

| Evidence class | Result |
| --- | --- |
| Source / host Node (WorldCover actual publish, no abort on covering jitter, late stale + source/LOD gates) | PASS |
| Compile / GPU / visual / FPS | not run — OPEN |
| Browser / build / CI / deploy | not run — OPEN |
| Git HEAD vs `78bad9f11` ancestry | unresolved (CLI denied) |

## Combined basic+detail release candidate build (220736c98, 2026-11-23)

Exact worktree HEAD (gitdir `HEAD` file; `Shell(git)` denied by
`.cursor/cli.json`): `220736c98ddd864a49c241546bab1ff170047ea4`.
Allowed edit: this doc only. No install / root / CI / browser / GPU / deploy.

Same reviewed sandbox as 0410cd3b (read-only source):
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox`.

Staged into this worker only (missing generated inputs; no npm install):

- copied `pkg/physics_wasm.js` (14066) + `pkg/physics_wasm_bg.wasm` (58202)
- junction `node_modules` → sandbox `node_modules` (`jsdom@26.1.0`)
- junctions `tiles-60s`, `tiles`, `tiles-lod` → sandbox `dist/assets/...` packs

| Pack | Manifest check |
| --- | --- |
| ETOPO `tiles-60s/manifest.json` | 433973 B, SHA `d226a282…a1b844`, status complete — matches 0410cd3b |
| BMNG `tiles/manifest.json` | 42055 B, SHA `6a3081af…93800f`, status complete — matches 0410cd3b |
| BMNG `tiles-lod/manifest.json` | 1735 B, SHA `6c8df016…cb07e7`, status complete — matches 0410cd3b |

```text
node --test tests/public-docs.test.mjs
→ 6 pass / 0 fail / duration_ms 437.0286

node tools/build.mjs
→ exit 0, 48.2s; Reusing complete SHA-verified BMNG level pyramid
```

`dist/build-info.json` (no `AIR_BUILD_REVISION` override):

| Field | Value |
| --- | --- |
| revision | `220736c98ddd864a49c241546bab1ff170047ea4` |
| dirty | **true** (honest; staged prereqs / `.cursor/cli.json` / this doc) |
| builtAt | `2026-11-23T14:14:06.767Z` |
| prelude | `prelude.7485244193.js` SHA256 `748524419321f629b1a97ee10864fd9adf6f3d0db2e422dfb2aa325564e4b631` |
| app | `app.70befea495.js` SHA256 `70befea495a71e3af7bbb93beb051a89743ba3ee9c51ccf32be937dbc0c20f2b` |
| character | `character.67333106de.js` SHA256 `67333106de45ca46a59d81ca9c6093c00dde8a66bec36a2c009a071125545738` |
| css | `styles.be87a848e6.css` SHA256 `be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917` |
| planetDetail | `planet-detail-worker.a5ff1d0fe8.js` SHA256 `a5ff1d0fe878127753311311ee706061e9e3903abf0cb8ef33c6c75ad98a1f0b` |

| Gate | Result |
| --- | --- |
| Public docs link test | PASS (6) |
| Pack verify vs 0410cd3b inputs | PASS |
| `node tools/build.mjs` once | PASS (dirty retained) |
| Browser / GPU / visual / FPS | not run — OPEN |
| CI / deploy / install | not run — OPEN |

## allowDetail===false retention guard (this worktree, 2026-11-23)

Regression on `220736c98`: pack/`plan` already returned null when
`view.allowDetail===false`, but host `retainPlanetDetailPlan(stickyDetail, …,
{ fresh: null })` could keep a covering prior and continue pending/installed
detail. Fix: retain returns null on explicit disable; host clears `stickyDetail`
before planning; cancel pending on key change to parent; re-enable republishes.

```text
node --test --test-timeout=5000 tests/imagery-detail-boundary-cancellation.test.mjs
→ 10 pass / 0 fail / duration_ms 95.7676
```

| Case | Observed |
| --- | --- |
| retain `allowDetail===false` + fresh null/east → null | PASS |
| retain fresh=null without disable still covers | PASS |
| Pending detail + disable → abort; no late detail publish | PASS |
| Installed detail + disable → sticky NASA parent; re-enable → west detail | PASS |
| Prior parent/detail jitter / leave / dispose (9 cases) | PASS |

| Evidence class | Result |
| --- | --- |
| Source / host Node (disable clear + cancel + re-enable) | PASS |
| Compile / GPU / visual / FPS | not run — OPEN |
| Browser / build / CI / deploy | not run — OPEN |

## Final offline release evidence (d4d85b214, 2026-11-23)

Method: same as f0f1d363 / 0410cd3b prepared-archive staging in this isolated D
worker. HEAD (gitdir file; `Shell(git)` denied):
`d4d85b2142bd9b8702fc39469ab015afdfe26c63`. Sandbox read-only:
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox`.
Staged only: copied `pkg/physics_wasm.{js,wasm}`; junctions `node_modules`,
`tiles-60s`, `tiles`, `tiles-lod`. No install / browser / CI / deploy / retry.

| Pack | Manifest |
| --- | --- |
| ETOPO `tiles-60s/manifest.json` | 433973 B, SHA `d226a282…da1b844`, status complete |
| BMNG `tiles/manifest.json` | 42055 B, SHA `6a3081af…93800f`, status complete |
| BMNG `tiles-lod/manifest.json` | 1735 B, SHA `6c8df016…cb07e7`, status complete |

```text
node --test --test-timeout=5000 \
  tests/imagery-window-boundary-cancellation.test.mjs \
  tests/imagery-detail-boundary-cancellation.test.mjs \
  tests/planet-imagery-window.test.mjs \
  tests/planet-imagery-view-host.test.mjs \
  tests/imagery-publication-errors.test.mjs \
  tests/detail-imagery-demand.test.mjs \
  tests/detail-imagery-plan.test.mjs \
  tests/public-docs.test.mjs
→ 64 pass / 0 fail / duration_ms 569.5134

assertWebRuntimeInputs / assertTerrainReleaseAssets / verifyBmng* → PASS
node tools/build.mjs → exit 0, 62.1s; Reusing complete SHA-verified BMNG pyramid
```

`dist/build-info.json` (no `AIR_BUILD_REVISION` override):

| Field | Value |
| --- | --- |
| revision | `d4d85b2142bd9b8702fc39469ab015afdfe26c63` |
| dirty | **true** (honest; staged prereqs / `.cursor/cli.json` / evidence docs) |
| builtAt | `2026-11-23T14:23:22.527Z` |
| prelude | `prelude.89c36a675c.js` SHA256 `89c36a675ced32ebece0afb4c5258f1ecb3a281b68c3034cab2e5ed94a2f0f76` |
| app | `app.221b26d24c.js` SHA256 `221b26d24c0009ca018995d128886719f23957bdbfca08320eb94c6926bf2b36` |
| character | `character.cd768805fe.js` SHA256 `cd768805fe2879ac9230b22b4ba69bb40bbdb38197d43c975a509d9bfade5653` |
| css | `styles.be87a848e6.css` SHA256 `be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917` |
| planetDetail | `planet-detail-worker.a5ff1d0fe8.js` SHA256 `a5ff1d0fe878127753311311ee706061e9e3903abf0cb8ef33c6c75ad98a1f0b` |

| Gate | Result |
| --- | --- |
| Combined imagery + public-docs Node | PASS (64) |
| Pack verify + `node tools/build.mjs` once | PASS (dirty retained) |
| Runtime UI / browser / GPU / visual / FPS | not run — OPEN |
| CI / deploy / install | not run — OPEN |

Scoped sources (CPU-host retention only): `engine/world/planet-imagery-window.mjs`,
`engine/world/detail-imagery-plan.mjs` (`retainPlanetDetailPlan` /
`allowDetail===false`), `env/browser/planet-imagery.mjs` (`stickyWindow` /
`stickyDetail`), `env/browser/streamed-detail-imagery.mjs`. Invariants: geographic
coverage+same LOD only; no timer deferral; leave/overview/dispose/provider/LOD/
refresh/failure/partial/explicit disable invalidate immediately; aborted jobs
cannot late-publish. Not browser texture, GPU, image, or FPS acceptance.

## Clean packaging (D:/AirImClean, 2026-11-23)

Distinct from prior dirty worker builds. Owned empty Git worktree
`D:/AirImClean` at HEAD `d7cd7acb9d419fef29c306e9d528a74738010547`
(gitdir `…/worktrees/AirImClean/HEAD`). No tracked edits there; no
Cursor/settings/origin/verifier changes; no install / browser / CI / deploy.
`AIR_BUILD_REVISION` unset. Porcelain empty before and after ignored staging.

Reuse of reviewed sandbox
`D:/Air-QA-Temp-20261120/forest-wasm-built-candidate-a51ecd85/sandbox`:
copied ignored `pkg/physics_wasm.{js,wasm}` (14066 / 58202); junctions
`node_modules` → `D:\Air-QA-20261120\node_modules`, ETOPO
`assets/world/terrain/global/tiles-60s`, BMNG `tiles` + `tiles-lod`.

| Pack | Manifest |
| --- | --- |
| ETOPO `tiles-60s/manifest.json` | 433973 B, SHA `d226a282…a1b844`, complete |
| BMNG `tiles/manifest.json` | 42055 B, SHA `6a3081af…93800f`, complete |
| BMNG `tiles-lod/manifest.json` | 1735 B, SHA `6c8df016…cb07e7`, complete |

```text
assertWebRuntimeInputs / assertTerrainReleaseAssets /
verifyBmngReleasePack / verifyBmngPyramidPack → PASS
node tools/build.mjs → exit 0, 45.2s; Reusing complete SHA-verified BMNG pyramid
```

`D:/AirImClean/dist/build-info.json` (builder provenance; no override):

| Field | Value |
| --- | --- |
| revision | `d7cd7acb9d419fef29c306e9d528a74738010547` |
| dirty | **false** (required clean) |
| builtAt | `2026-11-23T14:31:26.901Z` |
| prelude | `prelude.bcdfc32635.js` SHA256 `bcdfc326354322aee16ab3bb8cbd09ca40dc81506461aa74cf59871d30495e55` |
| app | `app.c7ae07ebca.js` SHA256 `c7ae07ebcaea0c5e2ab06e804662b76d14ea43df8056ecf7cebcca063fd39105` |
| character | `character.cd768805fe.js` SHA256 `cd768805fe2879ac9230b22b4ba69bb40bbdb38197d43c975a509d9bfade5653` |
| css | `styles.be87a848e6.css` SHA256 `be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917` |
| planetDetail | `planet-detail-worker.a5ff1d0fe8.js` SHA256 `a5ff1d0fe878127753311311ee706061e9e3903abf0cb8ef33c6c75ad98a1f0b` |

| Gate | Result |
| --- | --- |
| Clean HEAD + porcelain empty | PASS |
| Pack verify + one `node tools/build.mjs` | PASS (`dirty=false`) |
| Browser / GPU / visual / FPS | not run — OPEN |
| CI / deploy / install | not run — OPEN |

## Clean dist offline verifyWebRelease (2026-11-23)

Independent air_validator check. Unchanged
`tools/verify-web-release.mjs` + injected local-disk fetcher over
`D:/AirImClean/dist` only. Placeholder HTTPS address satisfies the API
contract; **no server, browser, TLS, or served-deployment claim**.
jsdom from existing `D:/AirImClean/node_modules` (same packaging resolution);
no install. Worker MIME exercised as **simulated fixture only**
(`content-type: application/javascript` on disk Response headers).

```text
verifyWebRelease('https://stand.example/',
  'd7cd7acb9d419fef29c306e9d528a74738010547', { fetcher: localDisk })
→ PASS
```

| Check | Result |
| --- | --- |
| `entrypoints` | `landing=/`, `game=/ground/` |
| `dirty` | `false` |
| `revision` | `d7cd7acb9d419fef29c306e9d528a74738010547` |
| `builtAt` | `2026-11-23T14:31:26.901Z` |
| Landing HTML | refs `landing.84e067c655.js` / `landing.00c6d53919.css`; links `/ground/` |
| Ground HTML | single `<base href="/">`; refs prelude/app/character/css names |
| UI assets | 4 declared paths exact bytes+SHA256 |

| Bundle | Bytes | Full SHA256 |
| --- | ---: | --- |
| `landing.84e067c655.js` | 14710 | `84e067c655f6ffb85098560f0055753af62f17401278742ab8c567a757178ca2` |
| `landing.00c6d53919.css` | 11554 | `00c6d53919d0ea81426faf1baa587a2de482a0902f29f606f94f61dba54e1c0a` |
| `prelude.bcdfc32635.js` | 1381230 | `bcdfc326354322aee16ab3bb8cbd09ca40dc81506461aa74cf59871d30495e55` |
| `app.c7ae07ebca.js` | 514261 | `c7ae07ebcaea0c5e2ab06e804662b76d14ea43df8056ecf7cebcca063fd39105` |
| `character.cd768805fe.js` | 1136577 | `cd768805fe2879ac9230b22b4ba69bb40bbdb38197d43c975a509d9bfade5653` |
| `styles.be87a848e6.css` | 10239 | `be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917` |
| `planet-detail-worker.a5ff1d0fe8.js` | 7629 | `a5ff1d0fe878127753311311ee706061e9e3903abf0cb8ef33c6c75ad98a1f0b` |

| MIME fixture | Result |
| --- | --- |
| Worker `application/javascript` | PASS (integrity path) |
| Worker `text/plain` negative | REJECT `/planet-detail-worker.a5ff1d0fe8.js: worker JavaScript MIME required` |

| Gate | Result |
| --- | --- |
| Offline artifact integrity (Node + local-disk fetcher) | PASS |
| Real HTTP/MIME / HTTPS deploy / browser / GPU / visual / FPS | not run — OPEN |
| CI / install / retries | not run — OPEN |

## Catalog covering until z13 stream ready (seam 46.5/9.0/h3000)

Date: 2026-11-24. Scope: CPU-host `createStreamedDetailPack` admission only.
Allowed sources: `env/browser/streamed-detail-imagery.mjs`, this doc,
`tests/streamed-detail-imagery.test.mjs` (+ listed adjacent suites). No browser /
network / live GPU / install / deploy.

### Gap (failing before)

At lat `46.5`, lon `9.0`, height `3000`, catalog `createPlanetDetailPack` admits
covering `planet-detail-window/10/4300/989/imagery-window/7/133/30`. Public
`createStreamedDetailPack` previously preferred a cold `stream/…` **z13** plan
(`/world-data` remotes missing/unready), dropping the covering prepared catalog
identity before fine tiles existed.

### Fix

When covering prepared catalog LOD is coarser than the demanded stream and
required remotes are not yet in the progressive source, plan admits
``${catalogKey}/await-stream`` (prepared layers only). Load still fetches the
finer remotes (no loading starvation). Once remotes are `source.has`, plan
promotes to the normal `stream/…` key. Same-zoom missing neighbors, uncovered
views, `allowDetail===false`, cancel, and partial/blocked fallback are unchanged.
Same-window sticky retention still refreshes layer membership (footprint widen).

### Checks (this worktree)

```text
node --test --test-timeout=10000 tests/streamed-detail-imagery.test.mjs
→ 16 pass / 0 fail
```

| Case | Result |
| --- | --- |
| Seam cold z13 keeps covering catalog `/await-stream`; load publishes prepared + admits stream fetch | PASS |
| After successful remote fetch, plan promotes to `stream/…` z13 | PASS |
| Uncovered Tokyo stream, disable, cancel, same-zoom partial neighbors | PASS |
| Prior streamed-detail suite (14 cases) | PASS |

```text
node --test --test-timeout=10000 \
  tests/streamed-detail-imagery.test.mjs \
  tests/regional-detail-imagery.test.mjs \
  tests/global-detail-progressive.test.mjs \
  tests/detail-imagery-plan.test.mjs
→ 42 pass / 0 fail / duration_ms 178.5513
```

| Suite | Result |
| --- | --- |
| streamed-detail-imagery (16) | PASS |
| regional-detail-imagery (10) | PASS |
| global-detail-progressive (6) | PASS |
| detail-imagery-plan (10) | PASS |

| Evidence class | Result |
| --- | --- |
| Source / Node host (`createStreamedDetailPack` seam admission) | PASS |
| Browser / GPU / visual / FPS / network live | not run — OPEN |
| Fetch residency budget (16) | preserved; no budget change |

## Static-camera partial stream recovery (2026-11-24)

Scope: ordinary `createPlanetImagery` + `createStreamedDetailPack` under a
fixed pose. Allowed sources only (this doc, `planet-imagery.mjs`,
`streamed-detail-imagery.mjs`, two focused test files). No browser / network /
deploy / install.

### Repro (before)

Same-zoom streamed plan with one prepared neighbor: remote 502 left
`activeKey` on the full `stream/…` key with coverageMask 15 while status was
`partial 1/3 layers`. Pack next returned `…/partial`, but host
`retainPlanetDetailPlan` kept the full key (same zoom/source), so static
`update` early-returned and never re-entered load / retry promotion.

### Fix

`createPlanetImagery` prefers `freshDetail` when sticky/fresh share the same
atlas window identity (strip `/layers/…`, `/await-stream`, `/partial`) but
differ in key. Geographic west↔east retention unchanged. Budgets unchanged.
Stable 404 unavailable still probes once then stays quiet; explicit
`retry()` recovers; `allowDetail===false` cancels without late publish.

### Checks

```text
node --test --test-timeout=10000 \
  tests/imagery-detail-boundary-cancellation.test.mjs \
  tests/streamed-detail-imagery.test.mjs
→ 27 pass / 0 fail
```

| Case | Result |
| --- | --- |
| Static pose adopts `/partial` after failed fill; no per-frame repeat IO | PASS |
| `retry()` promotes full expected layers; ready pose stays quiet | PASS |
| Tokyo 404 unavailable stable under static frames | PASS |
| Disable cancels pending; no late stream publish | PASS |
| Pack readiness: failed neighbor surfaces blocked `/partial` | PASS |

| Evidence class | Result |
| --- | --- |
| Source / Node host | PASS |
| Browser / GPU / visual / FPS | not run — OPEN |
