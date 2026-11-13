# Solar history integration gates

Read-only coordinator and independent Popper review against caa0ce1cc.
This is a production-admission audit, not runtime acceptance or a new GPU run.

## Blocking ownership gaps

1. `rhi/webgpu.js` drawView refuses known external primary/raster/refit paths
   for tracked owners. It has no positive RHI-owned certificate identifying
   the current hit-texture producer, target generation and view. Keep those
   exclusions; add canonical-trace-only positive admission before activation.
2. `rhi/webgpu.js` submission notification does not commit/discard solar
   history. `tools/rocket-rhi-frame-gpu.mjs` explicitly wraps encode, opens an
   error scope, calls owner.afterSubmit(encoder, validation), waits and discards
   on failure. That QA ownership cannot be assumed in the ordinary host.
   Integration must own matching encoder, validation result, submission fence,
   abort/discard and fenced disposal. Never advance a phase on encode alone.
3. Texture uploads bypass packed scene-buffer tracking. This is not proof that
   every albedo update invalidates the cached solar integral: material/cloud/
   glow composition stays current. Authenticate the admitted primary and solar
   entrypoint dependency closures first. Track only texture/sampler generations
   that affect geometry, cached transport or eligibility; reject unknown input.

## Next acceptance sequence

Validation boundary hardened: `rhi/solar-cycle-history.mjs` now treats non-null
resolved validation values as failure, matching native WebGPU popErrorScope
semantics. Null/undefined indicate success. Previously only rejection failed;
the QA driver converted GPUError explicitly, but future host callers could omit
that conversion. Tests confirm a resolved error never publishes, still waits
for the queue fence, prevents reuse and permits safe later disposal. Twenty
focused lifecycle/key/dispatch tests pass. No new live GPU/FPS qualification.

Target subkey implemented after this audit: tracked RHI owners now capture the
live frame-target generation and dimensions in version SCN2 (48-byte prefix).
The provider is constructed inside RHI, not supplied by the caller. Replacement
at identical dimensions and dimension-only changes both change the key; invalid
metadata refuses packing. Legacy standalone SCN1 fixtures remain unchanged.
Eleven focused dispatch/key/archive tests pass. This is not a primary-producer
certificate, lifecycle integration or a new GPU run; those gates remain open.

- Add the canonical primary producer certificate and target/view identity.
- Couple history lifecycle to actual RHI submission and abort, with explicit
  rejection tests for wrong encoder, failed validation, failed fence, resize,
  source-bank replacement and disposal during a pending submission.
- Run a full-RHI geometry mutation/reset pair against canonical images, not
  synthetic hit-depth helpers. Measure complete frame cost including the CPU
  comparison overhead. Test the ordinary host before selecting any default.

Keep history OFF until these gates pass. Stationary frozen-cohort timing is
useful evidence but does not establish moving-camera acceleration, browser FPS,
native parity or NVIDIA compilation latency. Do not resume cost-rejected
interval partition experiments as a substitute for these gates.
