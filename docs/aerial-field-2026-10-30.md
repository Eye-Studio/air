# Dense Aerial Field Candidate

## Status

Default OFF, loopback precision QA only. Not deployed and not accepted as a
performance improvement. This is a dense quarter-resolution producer followed
by a full-resolution resolve, not the rejected masked-lane aerial quad.

## Implementation And Invariants

- `shaders/webgpu/ray-aerial-field.js` transforms canonical unpruned atmosphere
  source before stage selection. The producer uses metric depth/normal and ring
  flags only; all four pixels must satisfy the eligibility gate. Invalid and
  partial quads write an invalid sentinel and resolve with the exact integrator.
- `rhi/webgpu-aerial-field.js` owns one local-view rgba32float texture. Producer
  and resolve are separate passes; each eye completes both before reuse. Storage
  texture counts are three and seven, with no FrameUniform ABI change.
- Depth agreement is NOT a visibility/radiance error bound. Homogeneous length
  rescaling is approximate. Direct sky and secondary transport are unchanged.
- `rhi/webgpu-pro-pipelines.js` prepares both pipelines in the pinned clear bank.
  Cloud catch-up excludes them. Actual atmosphere/cloud frame demand selects the
  path, not scene capability. Disabled/default graphs allocate no field texture
  or field pipeline layouts. Existing device-session compilation cache is reused.
- `env/browser/render-variant-qa.js` exposes explicit prepare and enable controls
  only for loopback precision QA with framePerf and aerialField=1. Preparation
  leaves the baseline active. Scene abort retires controls and late callbacks.

## Reproducible Evidence

Run `node --test tests/aerial-field-{builder,host,owner}.test.mjs` by spelling
the three paths explicitly on PowerShell, plus `tests/render-variant-qa.test.mjs`.
Set AIR_WGSL_VALIDATOR to `native/target/debug/wgsl-validate.exe` for actual Naga.
The builder suite passed nine tests including 72 module validations. Host suite
passed six tests, including cloud publication during preparation. Full suite
before the final additional host test: 2564 pass, one skip, zero failures,
59.187 seconds; final host suite was rerun successfully.

Generate a fresh fixture with `node tools/aerial-field-fixture.mjs <fresh.json>`.
Serve it beside `tests/aerial-field-gpu.html` as aerial-field-fixture.json and
copy the production owner as aerial-field-owner.js. No substitute atmosphere
math is used. The actual Chrome run is recorded under
`docs/evidence/aerial-field-2026-10-30/`.

Actual GPU: 992020 F16 output components across day, sunset, night, depth edges
and atmosphere OFF, max difference zero for these synthetic inputs. Poison and
omitted-producer controls each changed 22716 pixels; complete next-frame
production repaired max error to zero. Device errors were empty. Unfiltered
console retains earlier FBX warnings, not current-run GPU failures.

Alternating AB/BA, 16 warm and 24 measured samples per case, timestamp-query:
checker fallback baseline 0.262144 ms vs field total 0.294912 ms; smooth plane
0.196608 vs 0.262144 ms. Total includes BOTH field passes and their gap. These
cheap synthetic cases are slower and are not a full-scene FPS result. Earlier
run timings differed; no controlled clock/adapter qualification is claimed.

## Open Gates

Full-relief same-scene OFF/ON/OFF, total GPU time including extra resources and
dispatch, fixed settings/data/camera, image comparison, actual space/ordinary
moving-Sun regression, and native GPU acceptance remain open. No game artifact
was built or replaced in this checkpoint; sole HTTPS4173 still serves accepted
02c4910c. Do not publish or enable this candidate based on numeric equality.

Codex specialist Ramanujan implemented the builder and reviewed host ownership.
Two review findings (cloud catch-up inclusion and unpinned preparation) were
corrected and tested. Worker closed. Cursor breaker remains in effect; no paid
Cursor dispatch occurred.
