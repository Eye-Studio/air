# Progressive core and emitter publication

## Implementation

The existing opt-in local-emitter absence policy can now coexist with
progressive core preparation. Default flags remain unchanged; no shader source,
math, binding layout or dispatch count is changed by this integration.

`rhi/webgpu-pro-pipelines.js` defers eager emitter initialization on the
progressive route. Preview exposes an immutable trace/preview/output pipeline
view; background preparation cannot insert canonical or optional handles into
that view. Core publication requires a real frame, prepared core leaves and a
complete, usable bank-matched emitter snapshot. Existing ready OFF handles
provide the fallback while requested ON variants prepare. Compiler completion
alone never publishes either set.

`rhi/webgpu.js` bypasses emitter resolution for preview and its scene uploads.
At the real-frame transition it captures requested lights, resets temporal
history and invalidates exposure. Once core is usable, the existing effective
frame resolver withholds light and lens energy until matching ON pipelines are
ready. Generated frames and stereo views keep the same published snapshot.
Late optional leaves and source-bank changes still require complete republishing.
Abort stops admission and drains already-started preparation jobs.

## Verification and limits

44 focused tests passed, including seven new combined tests in
`tests/progressive-emitter-integration.test.mjs`. These exercise the actual
pipeline factory with mocked GPU preparation, real progressive/emitter owners,
and extracted host admission/scene-upload blocks. They cover pending ON,
immutable preview, real/generated boundaries, late optional leaves, cloud-bank
changes, disposal before/during core and ON preparation, effective uniform/lens
masking and exposure/history reset. Existing ordinary emitter and progressive
tests remain passing; other incompatible modes remain rejected.

At this source-test milestone no actual GPU compilation, image comparison,
browser startup timing, ordinary FPS, native parity or deployment acceptance
was performed. The later real Chrome preparation/publication observation is
recorded separately in `progressive-emitter-browser-2026-11-16.md`; it does not
add image, cost, native or deployment acceptance.
The previous emitter full-RHI cost rejection and roughly95s first-submit result
remain valid (`local-emitter-rhi-result-2026-11-12.md`). Do not reinterpret these
lifecycle tests as overturning that rejection. Next qualification must exercise
this changed progressive route, not rerun the old unchanged ordinary cohort.
