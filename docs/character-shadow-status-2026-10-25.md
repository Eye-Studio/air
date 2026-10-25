# Asynchronous Character Shadow Status

## Contract And Scope

GPU refit already reduces its scalar rejection into presentation admission.
Previously a shader-rejected frame retained old imagery indefinitely without
telling the CPU that new poses were not being displayed. The earlier recovery
release552e53f4 only handled JavaScript setup/encode exceptions.

The status observation path samples the exact private refit status on its current
encoder after the refit kernels, before later submissions can overwrite it.
No shader/formula/mesh reduction is involved. COPY_SRC is added only to the
four-byte status allocation, not to the full mesh. Publication tokens do not
expose GPU buffers; observeStatus enforces the original encoder/lifetime.

A bounded asynchronous monitor maps staged scalar copies after submission.
It checks immediately on its first frame, then no more often than250ms, using
at most three retained four-byte MAP_READ buffers. Full-pool skips do not wait.
It must not wait for the GPU in encode/presentation, nor allocate per-frame
readbacks. Sampling is diagnostic/recovery, not a substitute for per-frame
GPU admission, which continues to reject invalid current images/history.

Nonzero scalar or failed observation latches CPU fallback, retaining the authored
mesh. Browser callback resets accumulation and refreshes the actual-owner UI;
next normal packet builds CPU BVH. Saved preference is unchanged. Disposed
renderers ignore late observations. Owners and borrowed buffers remain fenced
on retirement; cancellation is not converted into fallback.

## Sources

- rhi/character-shadow-status-monitor.mjs: bounded staging/cadence/map lifecycle.
- rhi/character-shadow-refit-pass.mjs: private status observation and COPY_SRC.
- rhi/webgpu.js: optional creation, after-submit mapping, failure latch/retirement.
- env/browser/character-shadow-gpu.mjs: browser module factory adapter.
- env/browser/app.js: accumulation reset and owner-status callback.
- tests/character-shadow-recovery-runtime.html: loopback-only status fault and
  healthy observation witnesses, not production fault-injection code.

## Verification

Cursor character-status-monitor-20261025-v1-51f28bf9 timed_out300.598s, no changes
or violations, no paid retry. Coordinator implemented module/tests and integration.
Codex Fermat reviewed the scoped change,35targeted tests PASS, found the A/B
toggle race: pending nonzero status was ignored while temporarily disabled.
Removed that guard; reviewer confirmed regression resolved with6recovery tests.
No live workers. Full1281tests/1280PASS/1SKIP/0FAIL,10.53s, explicit CPU WGSL
validator. Initial two suite failures were missing monitor mocks in extracted
disposal tests, fixed without weakening original teardown assertions. New
retirement case checks monitor fence failure retention and explicit retry.

Local trusted HTTPS4202 actual GPU status=1 mutation: PASS, full CPU packet
accepted, monitor1sample/1rejected/1buffer/pending0. All base passes READY,
movement/jump/image/localized fallback status/errors[] checked, app41ee1ffae7.
Final race-fix appab82a33d4e/character505c2e6025 late-status witness: two successful
GPU readings followed by actual encoded status poisoning; third reading rejects,
CPU full packet accepted, monitor3samples/1rejected/1buffer/pending0, full-ready
image/errors[]/Menu accepted. No raw GPU handles are exposed by snapshots.

Healthy-path final appab82a33d4e/character505c2e6025: PASS none witness reports
activeGPU,2samples/0rejected/1buffer/pending0; all base passes READY, movement/
jump/image/actualGPU status/errors[] and Menu accepted. Observed HUD82-85FPS
is not a matched overhead benchmark. Matched overhead remains unverified.
No timing/FPS benefit is claimed. This is sampled recovery, not synchronous
first-frame validation: a rejected initial image can remain cleared until the
asynchronous status arrives and CPU recovery submits. A GPU that never completes
mapping needs device-loss/timeout handling; sampling is not a GPU watchdog.
Native/M4 and full goal remain open.

## Publication

Runtimefd9348267071d0cd2476438ec1ebe66c589cef05 deployed to airengine.tech.
Actions40170472419 SUCCESS; build-push121100100324/deploy121100304236 SUCCESS.
Trusted HTTPS verifier confirms revision/build2026-10-25T06:50:03.982Z,
app.d6ccd59265.js1498126B/character.505c2e6025.js835199B and UI assets.
Clean source audit/build passed before push. Same existing Chrome tab ordinary
public menu->GPU selection->Lab, no diagnostic URL: appd6ccd59265 all base passes
READY, actualGPU settings status, final image/errors[] accepted. Restored QA CPU
choice and returned to public menu. Owned4202 stopped/no listener,4173 preserved.
Local injected recovery is not public fault QA; HUD74-85FPS is not matched timing.
