# Bounded Browser Bitmap Loading

`rhi/webgpu-textures.js:loadBitmap` owns one AbortController and a120second
deadline spanning fetch, response body, createImageBitmap and size limiting.
RHI forwards sceneLifetime.signal. Cancellation preserves the original reason,
including false/null. Timer and linked listener are removed on every outcome.
Null URLs start no request. Timeout or cancellation rejects boot with the
texture label and failing phase; it does NOT quietly substitute a placeholder.
Normal optional HTTP/decode failures retain the existing warning/null policy.
Unread HTTP error bodies are aborted before that fallback owner retires.

Browser decode cannot be forcibly cancelled. A late decoded/resized bitmap is
closed and rejected before GPU upload. Scene construction waits all bounded
load results, closes successful siblings if any load rejects, then propagates
the original failure. No GPU material allocation follows a rejected batch.
Per-load console phases identify fetch/body/decode/resize/ready without URLs
or any continuous per-frame logging.

## Verification And Limits

`tests/bitmap-load-lifecycle.test.mjs` exercises all four suspended phases,
late-result closure, exact cancellation, falsey reasons, malformed deadlines,
HTTP fallback request abort and fulfilled-sibling cleanup. Existing mip and
RHI-construction tests remain active. Test hosts explicitly supply real
AbortController/timer APIs; no browser-only globals are assumed in the VM.

Independent review caught the initially uncancelled HTTP error response; it is
now aborted before fallback, with a dedicated regression. Follow-up found no
remaining introduced scoped blockers. Device loss and mip-generation waits
are separate existing lifecycle gaps, NOT covered by this bitmap deadline.
Successful/upload-failing batch bitmap retirement also needs broader follow-up.

Actual compiled HTTPS4203 Labfront: all7nonnull requests reached ready, about
1.47s between first fetch and final ready, room/character/reflections rendered,
consoleerrors0, menu return works. This is not a cold GPU/FPS measurement.

Public5e7 had previously remained at17percent/Loadingtextures0.0s; all5distinct
asset bodies were independently HTTP200. The old reporter label is an instant
stage notification, NOT actual load elapsed time. This hardening makes waits
bounded and diagnosable, but does not establish that the old public hang was
caused by fetch or decode; a pre-request stage callback can still be the cause.
Public runtime acceptance must inspect the exact newly published revision.

## Constructor Integration Regression

The RHI constructor test also runs the actual bitmap loader while five decode
promises remain pending. Scene abort propagates its exact reason, destroys
the RHI device once, allocates no material texture, and closes every late CPU
bitmap after decode resolves. A separate actual-call-seam test checks signal
identity and falsey cancellation. These use real production JS functions with
mocked device/network/decode boundaries, NOT actual GPU or network evidence.
The broader constructor cases retain late-device and sibling-compiler drain
checks; restoring them in the primary tree must not omit these invariants.
