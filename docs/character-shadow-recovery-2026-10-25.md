# Full-Mesh Character Shadow Recovery

## Failure And Contract

Independent Codex reviewer Singer reproduced a wedged renderer after GPU refit
encode failure: setScene threw while retaining the open encoder, so every next
beginFrame rejected. The GPU capability still reported true. A conservative GPU
preflight can reject finite data that the CPU implementation can represent;
partial encode exceptions also close the refit owner.

The renderer now latches the failure, disables GPU refit and abandons the entire
unsubmitted encoder. It aborts any refit transaction, cancels the active timing
slot and clears frame/publication ownership. No failed commands are submitted.
A narrow AIR_CHARACTER_REFIT_RETRY_CPU error crosses the presenter boundary.
Browser app discards its rigid packet, marks accumulation for reset and returns
before committing character/camera/sphere motion history. Its already-scheduled
next RAF builds the original full CPU BVH through the existing capability branch.
No primitives, reduced mesh, readback, synchronous GPU wait or compiler retry.

The closed GPU owner stays retained until normal RHI disposal fences previous
submissions. CPU uploads bypass closed-owner invalidation; they overwrite the
same output with the authored full geometry. A failed owner cannot be re-enabled
by the diagnostic checkbox; the UI unchecks/disables it and reports CPU fallback.
Saved user preference remains GPU for a future scene entry, not silently rewritten.

Optional startup failure is isolated to refit/admission setup. It retires partial
owners and uses CPU. Cancellation and cleanup failure still reject construction;
unrelated shader/core failures do not enter this fallback. No shader source,
buffer ABI, optical equation, default quality or native path changes.

## Sources And Verification

- rhi/webgpu.js: optional preparation, failure latch, encoder recovery, getters.
- env/browser/app.js: narrow retry handling and localized actual-owner status.
- engine/settings-locale.js: RU/EN fallback status; title retains reason.
- tests/character-shadow-recovery.test.mjs: actual production method-body probes
  cover startup rejection, cancellation/cleanup, preflight/partial failure,
  next CPU upload, timing slot and host history/rigid behavior.
- tests/character-shadow-settings-host.test.mjs: fallback status/reason and
  diagnostic control disabled/unchecked without changing stored preference.

Singer independently ran50focused tests and real-refit-owner/CPU probes; no
blocking counterexample in the scoped patch. Diagnostic-checkbox P3 found and
corrected afterward with coordinator test. No edits or browser use by reviewer.
Full1272tests/1271PASS/1SKIP/0FAIL, explicit CPU WGSL validator;10.19s.
Build appb9f0f5fad3/characterf2c076e225 passed before browser injection tests.

Runtime fixture tests/character-shadow-recovery-runtime.html is loopback-only,
copied manually into dist/ground after build. It loads the actual production
HTML/JS, intercepts only GPU factory setup and the public RHI call, and injects
one failure; no fault injection is shipped in the app. Use its documented URL.
Initial fixture base/ground wrongly resolved bundles; corrected to base/ before
acceptance. Do not treat that initial unstyled page as application failure.

Actual Chrome/HTTPS4202 appb9f0f5fad3 failure=encode: real GPU refit encode ran,
then injected exception; PASS witness confirms next full CPU packet accepted.
All base reflection/atmosphere READY, character movement/jump and image checked,
fallback RU status visible, errors[]. Warning preserves the intentional cause.
This is controlled recovery, not a claim of an ordinary driver fault or FPS gain.
failure=compile also PASS with an actual invalid WGSL compilation rejection;
normal CPU scene image, localized fallback status and Menu exit accepted,
all base passes READY and errors[]. Expected warning contains the WGSL cause.

Public c651c8a0 before this fix: ordinary GPU Earth and Lake fully READY/errors[],
W/Space movement/jump and actual GPU settings status accepted. Lake screenshot
shows matching articulated jumping shadow; Earth camera is inside dark house,
so that view alone does not certify its ground-shadow quality. Not M4/native.

## Open Limits

GPU shader status admission is separate: a nonzero GPU status retains prior
display/history without CPU readback. Consecutive rejection telemetry and
first-frame validity remain open; this patch does not claim to fix them.
Native/M4, all-angle/stereo/performance and full goal acceptance stay open.

## Publication

Runtime552e53f48bcb7dbd35241bf1fc6c8f6cd4556161 deployed to airengine.tech.
Actions40169279922 SUCCESS; build-push121096661778/deploy121096868593 SUCCESS.
Trusted HTTPS verifier confirms revision/build2026-10-25T06:30:24.712Z,
app.10288f7895.js1497242B/character.f2c076e225.js832600B and declared UI assets.
Clean source audit and clean552e53f4 build passed before push. Same existing
Chrome tab: ordinary public Lab all base passes READY/app10288f7895, actualGPU
settings status, image checked and errors[]. CPU selection restored for QA and
returned to public menu. HUD77-83FPS is unmatched observation, not a speedup.
Owned4202 server stopped/no listener, stable4173 preserved. No live workers.
