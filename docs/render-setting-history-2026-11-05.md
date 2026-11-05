# Appearance Setting History Cuts

## Defect And Implementation

Reflection controls changed frame parameters without invalidating old rendered
history. This differed from existing shadow/DOF settings. A generated-frame slot
could therefore defer the new setting; temporal accumulation retained radiance
from the previous state. The same omission affected light/atmosphere controls,
ambient mode, filtering, post sharpening and motion-blur strength.

`env/browser/app.js::listenRenderSetting` wraps the existing scene-lifetime event
registration. Before invoking the original callback it sets
`forceResetAccumulation=true` and clears `lastRayCamState`. All original value
conversions/callbacks remain. The wrapper preserves event receiver/argument,
options, scene-abort cleanup and closed-scene registration rejection. It does not
modify generic `listenScene`, physics controls, keyboard/pointer events or
continuous automatic exposure. Twenty-nine explicit appearance controls use it.

The existing `motionCutRequested` captures this setting cut BEFORE camera-motion
classification, feeds `resetMotionBlur`, and forces `shouldRenderRayFrame` true
even when frame-generation interval would otherwise skip. The packet carries the
reset into post word9. Existing shared post WGSL refuses both real/generated
history accumulation on reset. No alpha formula, shader, layout, sampling method,
default or steady-frame work changed. This is not frame-generation implementation
or a solution for base Earth FPS.

## Verification

`tests/render-setting-history.test.mjs` executes the actual helper/registrations,
checks reflection switches in both directions and all three blur methods, all29
bindings, and excludes unrelated control classes. It executes the actual motion-
cut/reset/scheduling declarations for an otherwise skipped generated frame and
checks the host post-reset binding plus existing shader guard. Abort, closed-scene
and DOM callback receiver are checked independently. These are host/contract
tests, NOT GPU-image or live-browser acceptance.

Independent read-only review caught additional distance/radiance/post handlers
missed by the initial four-control patch. Those handlers now share this policy;
final review found no concrete issue. No paid Cursor retry or worker GPU runs.
Full tests and CI/public delivery outcomes are recorded separately when observed.
Full final application-source suite2944PASS/58SKIP/0FAIL,70.170s; four focused
tests pass after strengthening the independent closed-scene check. No shader or
native code changed. Disk-headroom preflight42105540088 succeeded using the
existing bounded policy: two old unused local tags removed,21285684KiB available,
ten newest tags/all container image IDs/volumes preserved. No threshold lowered.
The user said they WILL enable NVIDIA counters manually, not that it is done:
do not retry Nsight until an actual access-state change is confirmed. Automated
security/access changes remain prohibited by the current Computer Use tool.

## Delivered

Runtime7f84e1b86e7a4cacdc6a811723c4d56c14e6aea4 published; Deploy42105901667
attempt1 SUCCESS. Independent HTTPS verifier confirms exact revision, new
app.79d8b4a29f.js, five bundle contents and four UI assets. Both CI/release summary
and complete public verification JSON are tracked. No new shader/runtime-GPU or
browser-image/FPS check was performed. The full original goal remains open.
