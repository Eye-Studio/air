# Native Follow Obstruction And Public Controls Release

## Implementation

`native/src/camera/blockers.rs` mirrors the existing browser OBB policy in
`env/browser/app.js` (`isFollowCameraBlocker`, `resolveFollowCameraPosition`,
`pushCameraOutOfBlockers`) and `engine/collisions.js` (`intersectBoxJS`).
The camera is not a Jolt body: it ray-pulls against qualifying authored boxes,
uses radius0.18m, min ray hit0.05m, pullback0.243m, then three bounded push-out
passes with inflated half extents radius+0.02m. Queries subtract the scene's
f64 origin before using local box data; no world-coordinate f32 conversion.

`Camera::follow_player` now uses the browser desired-position formula
player-forward*distance+up*height_offset, with the basis evaluated at the player
for planetary scenes. Order: OBB pullback, existing surface clearance, OBB
push-out, existing surface clearance. Orbital tube constraint is retained.
Authored spawn, DEM heights, player solver and free-camera controls are unchanged.
Explicit `#[path="camera/blockers.rs"]` also supports probe binaries importing
camera.rs via path attributes; ordinary-binary success alone missed this.

This is a native implementation twin with executable source-oracle parity,
NOT a single shared implementation yet. Browser behavior has not been changed.
Native terrain ray-sweep/9-point clearance and the browser's separate body ray
are NOT newly ported here. Existing native endpoint surface clearance remains.

## Evidence And Important Correction

- Native129PASS/23ignored, all-targets checkPASS, windowed DX12 buildPASS.
- Four new camera tests include actual browser source extracted at test time,
  executed in Node, compared against128 rotated/thin/material-tagged/start-inside
  native OBB cases within1e-10. This isolates OBB behavior: terrain/body queries
  are stubbed out in the oracle and are not claimed as verified parity.
- Ordinary DX12 RTX3060Ti1280x800 loaded all optional shader groups, rendered
  Planet and accepted mouse camera rotation, with no error/panic/validation log.
  Existing instance14396 closed ONLY from observed MENU; rebuilt10356 returned
  to MENU and stays OPEN. HTTPS15260 and QA1570324445 preserved; QA returned MENU.
- Local browser Earth was opened in that existing QA tab and screenshot/errors[]
  recorded. BOTH browser and native start in a very dark house interior. Thus
  the prior handoff's suggestion that the initial image was solely a missing
  native wall-clearance defect was too strong. OBB parity was genuinely missing,
  but this patch does NOT fix or close the initial-view/indirect-lighting issue.
- Captures in `docs/evidence/native-follow-obstruction-2026-10-26/` show initial
  native/browser views and turned native view. Different sizes/settings and two
  active GPU clients mean these are NOT A/B FPS or photometric parity evidence.
- Browser heuristic intentionally retained: some short front/door wall segments
  fail its size predicate. Full wall clearance/all-angle visual acceptance and
  semantic camera-blocker authoring remain OPEN, not hidden by moving spawn.

Reproduce:

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt
cargo check --offline --manifest-path native/Cargo.toml --all-targets --features native-jolt
```

Ignored logs: `.air-agents/camera-blockers-{test,all-tests,all-targets,build}.log`
and `camera-blockers-app.{out,err}.log`. Read-only Cursor job4b303ef1 completed
122.844s, no edits/violations/retry; coordinator inspected actual sources,
implemented, tested and captured runtime. Token savings unmeasured.

## Published Rocket Controls

Actions40332793931 finished SUCCESS for runtime91e640746afd8a59a3a3419bed5865f9290ae166:
build121606298686, deploy121614419083. Trusted HTTPS release verifier passed at
`https://airengine.tech/`, builtAt2026-10-26T13:56:25.667Z, landing/game bundles
and declared UI assets checked. Exact Git-blob comparisons also passed:

| Asset | Bytes | SHA256 |
| --- | ---: | --- |
| rocket-flight.js | 21430 | c5ddc1ae924bbd1c27a5b6f345d9b61c37e309b48adaa586a484b025f7612478 |
| rocket-flight_bg.wasm | 131571 | e5573dbc99092a55b5a5b1baa481d6b59ee49c5118211dda0a6289f39a44095a |

`node tools/verify-web-release.mjs https://airengine.tech/ 91e640746afd8a59a3a3419bed5865f9290ae166`
passed; ignored log `.air-agents/rocket-controls-public-release.log`.
This proves delivery, not public GPU startup. Prior public Browsec alert was not
worked around or repeatedly dismissed; no new tabs/security/VPN changes or
manual Telegram sends. This native-only follow-up needs no second web deployment;
expected public runtime revision remains91e64074. Full goal remains ACTIVE.
