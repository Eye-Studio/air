# Planet Surface Stream Recovery

## Scope And Implementation

The user's active priority is terrain and satellite imagery on the whole
planetary surface, not a separate demonstration plane or shader experiment.
The full engine/game goal remains active. This is a recovery slice, not a claim
that global fine-detail quality or native/public delivery is finished.

`env/browser/app.js:ensurePlanetReliefStreams` now owns idempotent stream
creation. Camera detail can start without regional actor chunks. Actor relief
starts only when those chunks exist; Rocket keeps its immutable mission contact
frame. Boot and explicit geographic retry reuse the same owner factory. A failed
constructor can be retried, missing owners are reconstructed, existing owners
are retained, and closed scenes cannot create new owners.

Previously regional creation could throw before the camera owner was created.
Boot offered another opportunity, but explicit retry only retried existing
owners, leaving a missing owner absent after recovery. The new order retains a
working camera even when regional recovery fails. It does not change the
resident actor height field, meshes, Jolt solver or GPU terrain ABI.

`engine/terrain/relief-camera-residency.mjs:stats` distinguishes actual resident
actor/camera point fields from a resident demand key. The HUD reports
`camera-point=active|none`. Successful download/composition can legitimately
omit a camera field that overlaps protected ETOPO actor support. That exclusion
remains OPEN; do not remove it and silently change physical support under actors.

## Executed Checks

- Focused host/residency/retry tests: 19 PASS, zero failures. They execute the
  actual retry listener, constructor failure/recovery, independent regional
  failure, no duplicate owners, Rocket preservation, exact primary restoration,
  closed scenes and protected-but-not-installed point-field reporting.
- Full Node suite with `AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe`
  completed with exit 0 using the dot reporter. This includes preserved unrelated
  dirty candidates; it is not GPU/runtime acceptance of them.
- Trusted local HTTPS point verifier with `--prepare` returns pinned default
  region terrain/16/2880/1072, 1052676 bytes, SHA
  c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1,
  heights 338.574646..366.589417m. Imagery service HEAD probe passes and reports
  its default demand unprepared; HEAD is not a cook or proof of detailed photos.

## Ordinary Baseline, Not New-Code Acceptance

Existing Browser3 tab1570324445 uses the previous app.0a25fd11e7.js. No new
server, tab, native window or game build was created during its live compiler.
Earth actor spawn55.74/37.62, camera46.5/9.5 at4500m, explicit geoSun1.
Jolt terrain is active at actor129.4m; camera demand3032/696 and ESA source10m
LOD12 then11/eight prepared layers are reported. A mouse drag from700/300 to
700/600 creates an oblique view; real sloped terrain with photographic surface
is visible, not a floating quad. Its image remains soft and is NOT accepted as
finished surface quality. DOF was already OFF. Reflections were temporarily
turned OFF for geographic isolation; restore the setting after this check.

Evidence: `docs/evidence/planet-relief-recovery-2026-10-28/` baseline PNG,
full AX snapshot and logs. The early E_OUTOFMEMORY entry predates this page and
belongs to the terminated secondary-sky QA, not the current planet load.
Automated RAF is approximately1Hz; rolling GPU cost and transient HUD FPS are
not controlled full-ready foreground performance evidence. Reflections still
compile in the background, so no full-ready image/FPS claim is made.

Independent Codex Newton read-only review found the missing-owner lifecycle
and the protected-camera reporting distinction. No worker edits or runtime
checks; reviewed and closed. Cursor's preceding sky-fixture job timed out with
an incomplete draft; no new paid retry was dispatched for this slice.

## Next Acceptance

Address coherent fine coverage near protected fallback actors and planetary
photographic sharpness/LOD. Source30m DSM is not bare-earth DTM; source10m
photos do not imply submeter imagery. Global detail is on demand, not a claim
of a locally downloaded whole-world30m pack. Native consumption, public release,
ordinary final quality and controlled FPS remain open.

## New Local Build And Ordinary Activation

Source checkpoint a6a8d8df was pushed to the existing work branch. Previous
ordinary compiler finished specularSolarLighting134.569s and specularCompose49ms
at22:02:11Z. Reflections were restored ON and the page exited cleanly to menu
BEFORE replacing served dist. No compiler restart/interruption.

`npm run build` passes128.0s; SHA-verified ETOPO/BMNG packs are reused, not newly
downloaded. Local manifest a6a8d8df/dirty=true/builtAt22:06:53.300Z, app.76d9c7e361.js,
character.4bbf412797.js, styles.be87a848e6.css. HTTPS manifest and all five
app/character/styles/landing files match local bytes and filename hashes.
The strict release verifier correctly rejects dirty provenance; it was NOT
weakened or represented as a public release pass. Dirty Swiss/diagnostic shader
work remains separate from the scoped source commit. Public HTTPS still serves
clean7ed5a94c; remote main matches it. No production deployment performed here.

Actual new ordinary Earth reaches frames, Jolt129.4m and
`camera-relief=37/8|terrain/16/3032/696 · camera-point=active`, ESA source10m/LOD12/
eight layers. Current-page error count is zero; the retained21:49:54 driver
error is from the earlier terminated sky test. New-build overhead/oblique
evidence is retained separately. Image softness/full-ready/FPS and an actual
ordinary failure-then-retry interaction remain OPEN; the latter has executed
host-listener tests, not an injected real network failure.

Actual trusted HTTPS loaders also reconstruct both Moscow and Alps point fields
and a shared v4 packet14336196B.81samples in each region preserve actor and
camera heights exactly (maxerrors0); Alps min1549.494507/max3299.385742m and
center2434.155762m. `https-field-probe.txt` is real source-integrity/CPU-composition
evidence, not a new GPU ray test. Shader assembly passes; offline Cargo/Naga
check passes10.44s/52existing native warnings, with no native window restart.
