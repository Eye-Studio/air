# Combined progressive, emitter and sky-view lifecycle

No new renderer or shader primitive was added. Existing primarySkyViewState
can coexist with opt-in progressiveCore and localEmitterDemand. Defaults and
the previous cost/quality acceptance gates remain unchanged.

`tests/progressive-emitter-integration.test.mjs` now loads the actual sky split,
sky resource owner, Direct transport and progressive/emitter owners together.
Mocked GPU compilation holds primarySkyViewPrepare to prove that DirectPrepare
cannot prepare and core cannot publish before it completes. PREVIEW retains
the identical immutable three-pass view until real-frame publication.

The actual Direct encoding plan emits the existing sky producer before its
consumer on the same encoder for each view, then binds group3 uniform16B on
DirectPrepare. Two views have distinct buffers. Exact repeated current-frame
views reuse their producer; generated-frame demand cannot change the emitter
snapshot. The existing five Direct dispatches remain unchanged. Discard closes
the frame; compilation stop does not destroy resources, and owner disposal
executes its queue fence. A held producer is drained on cancellation and
cannot publish a late core or create a sky owner.

42 focused tests passed across the combined integration, sky pipeline/owner,
progressive host and emitter pipeline suites. The coordinator additionally
asserted per-view producer-before-consumer ordering and reran all10 combined
tests successfully. GPU calls are mocks: this does not prove actual pipeline
compilation, shader numeric equivalence, images, browser startup cost, ordinary
FPS, real headset stereo or native parity. No browser tab was reloaded and no
GPU experiment or deployment was performed for this test-only milestone.

Next changed-route check may use the existing explicit loopback
primarySkyViewState flag in the combined browser QA route. Preserve prior
surface/night regressions and frozen matched-v3/v4 limits from
`primary-sky-view-matched-rhi-2026-11-16.md`; do not enable defaults based on
these lifecycle tests or repeat an unchanged old GPU cohort.
