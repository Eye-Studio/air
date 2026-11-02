# Current-frame Sky Consumer Demand

## Scope

Research branch `codex/sky-consumer-demand-20261102` only. No ordinary feature
enablement, atmosphere approximation, radiance cache or production deployment.
The preceding status-only goal response was NO PROGRESS; this continuation is
PROGRESS through shared implementation and actual workload evidence. The full
game/native/performance goal remains open. Main knowledge commit f3bf4e95 closes
the rejected SSR trial; public runtime remains 4d133dcc.

The historical full 256x128 sky LUT gained in one Earth view and regressed in
space. Its exact temporal cache also invalidates with the moving Sun. Neither
is repeated or silently enabled here. This step supplies the missing actual
consumer workload, not another assumption based on scene name or source length.

## Method And Invariants

`shaders/webgpu/sky-consumer-demand.mjs` emits two small shared WGSL kernels.
Primary scans current GBuffer metric distance, including the actual eye offset.
Specular scans compact dry 384-byte records immediately after each Expand,
before bounded tile scratch is overwritten. Consumed ABI offsets and actual
Solar eligibility/miss policy are checked. Inactive records short-circuit before
reading stale apply/distance fields. Each 64-lane group reduces four counters
in workgroup memory, then performs four leader atomics, not per-pixel atomics.
The counters are pixels, eligible, sky and invalid; partial/invalid totals reject.

`rhi/sky-consumer-demand.mjs` owns one bounded asynchronous observation. Frame,
view slot/dimensions/offset and bank key accompany the result. Every tile must
appear once, in order, from one plan and view; seal requires complete coverage.
Readback mapping starts only after the caller's successful queue submission.
Busy observations are skipped, never waited on by render encoding. Submitted
resources survive mapping; concurrent disposal callers share retirement. An
unsubmitted encoder must be discarded before abort/destruction. Failures latch;
there is no automatic retry, transport skip or negative visibility certificate.

Optional `stageObserver` in `rhi/webgpu-glass-transport.js` runs inside the
existing grouped pass. Pipeline and all cached bindings are invalidated after
the callback; the following production stage restores them. Frame targets only
forward the explicit `specularStageObserver` option. Ordinary callers never
create the counters or add GPU work. This is graphics/RHI work, not game logic.
The WGSL is shared; a native host integration is NOT implemented by these tools.

## Executed Evidence

Headless Vulkan on RTX3060Ti / NVIDIA617.42 executed the actual Specular kernel
with 63 controlled records, poisoned inactive fields and a partial workgroup:
63 pixels,41 eligible,21 sky,20 surface. Pipeline creation31.6275ms is an
uncontrolled wall-time observation, not a startup benchmark or GPU frame time.
An omitted valid-layout producer leaves all output poison and fails completion.
One eligible NaN distance gives invalid=1 and decoder rejection. The first draft
used reserved WGSL identifier `active`; real GPU compilation caught it, final
shader uses `reflectionActive`. Raw rejection retained, not counted as success.
The analyzer reconstructs current fixtures and checks exact input/source hashes,
markers, counts and both negative controls, rather than trusting report PASS.

Actual browser QA reused the existing HTTPS4173 game artifacts (app6fbe153e23)
and Chrome tab; only the two explicit RHI hooks were staged as raw replacements.
No new server, tab, native game or changed game bundle was started. Both kernels
executed on the same actual frame110, view0,788x559:

| Consumer | Pixels | Eligible | Sky | Surface |
| --- | ---: | ---: | ---: | ---: |
| Primary |440492|440492|48188|392304|
| Compact Specular |440492|23782|14256|9526|

Combined unbounded primary/Specular sky queries:62444. Expand source SHA256
20d09b88ef194f6bcb3cc01e23bfb43b00605b15f758fbe2327984d64ba6b1de,
the same original source used by the preceding SSR cost test. Earlier frame82
Specular-only observation gives the same counts. Console errors0; full requested
base atmosphere/reflections ready. Image retained. These are exact observed
counts for this view, NOT a different view, moving scene, cache quality, cost
improvement, foreground FPS or complete illumination/path demand. QA RAF was
limited near1Hz; idle timestamp medians in its overlay are not a performance gate.

The final paired-request busy guard was added after the actual frame110 capture;
no kernel/resource/dispatch math changed. Its final UI path is not separately
claimed GPU-executed. Successful original menu retirement is checked separately.

Independent Codex worker supplied14 source/ABI/decode/Naga tests and lifecycle
review. Review found stale preparation publication, stale source identity,
unsubmitted cleanup, concurrent disposal and paired-map busy hazards; corrected.
Coordinator owner/hook tests8PASS, affected combined tests42PASS, actual Naga
validates both kernels. Final full suite2917tests:2890PASS,27skip,0fail,62.98s.
Assembly check PASS; this does not imply new native gameplay or whole-scene FPS.
Candidate build PASS125.8s, app2b8d334916/characterad414e9e11/stylesbe87a848e6,
revision f3bf4e95 plus local changes. It was NOT substituted for the accepted
local/public game during the actual counter test and is not a clean release.
Existing Cursor model-executor breaker retained; no paid automatic retry.

## Next Decision

Do not claim that62444/32768 translates into a frame speedup. In particular,
Specular alone has fewer sky calls than the old full-table texel count. A new
candidate should reduce producer coverage to actually demanded/view directions,
keep the current frame's physical inputs and exact fallback for unavailable
samples. It must still pass HDR/moving/horizon/seam quality and total GPU cost,
including producer, filtering, dispatch and demand overhead. No fixed LUT or
approximate temporal reuse is authorized by this measurement. The geometry/Solar
work and unacceptable NVIDIA startup remain unresolved.

```text
node --test tests/sky-consumer-demand.test.mjs tests/sky-consumer-demand-owner.test.mjs
node tools/sky-consumer-demand-fixture.mjs stage <new-fixture-directory>
gpu-buffer-fixture <directory>/fixture.json <directory>/report.json
gpu-buffer-fixture <directory>/omitted.json <directory>/omitted-report.json
gpu-buffer-fixture <directory>/invalid.json <directory>/invalid-report.json
node tools/sky-consumer-demand-fixture.mjs analyze <directory>
node tools/stage-sky-consumer-scene.mjs <existing-served-dist>
```

The omitted command intentionally returns nonzero for missing completion.
Evidence: `docs/evidence/sky-consumer-demand-2026-11-02/`. Do not rerun these
completed fixed-view counts/63-record controls unchanged as a new milestone.
