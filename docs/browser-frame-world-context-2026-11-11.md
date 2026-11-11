# Browser Frame Context And World Costs

This closes an observability gap, NOT the reported3FPS regression. No render
algorithm, quality setting, shader source, physics result or frame order changes.

`env/browser/app.js` adds measurements only under the existing `framePerf=1`
session: Rocket advance, terrain interest/publication, player physics +terrain
constraint, camera relief request/publication, and imagery sample/update. These
are synchronous CPU subsets, not totals to add to existing inclusive timings.
Network/Worker work and promise completion outside these spans are NOT included.
Without profiling there are no additional clock reads, phase objects, source
status queries or context snapshots; source-span tests check off/on call order.

The completed CPU frame submits actual render/output dimensions, clamped
pixelScale, selected solver/camera, constructed view stereo state, camera height/
FOV, RHI relief current/requested/state, and published view packet schema. These
are CPU host observations, NOT a raw GPU-packet/readback or automatically matched
benchmark cohort. A frame deferred before completion retains the previous frame
context. Display dimensions mean canvas output target, not OS display pixels.

`env/browser/presenter.js` owns a frozen primitive-only context; unknown fields
are ignored, strings bounded64characters, nonfinite/nonprimitive values omitted
as null. Exactly five known world-phase rings use existing bounded quantiles.
Missing/invalid phases retire stale statistics. Reset/disposal removes context,
and late disposed callbacks cannot overwrite successor sessions.

`window.EngineFramePerf.snapshotActive()` reads the current owner without
creating/replacing a session or allocating a panel. It returns null when absent.
No telemetry, network delivery, persistence or automatic data export is added.
The existing debug panel displays context and CPU world subsets, is60vh bounded
and scrollable, and contains its wheel events instead of forwarding game zoom.

Verification: deterministic VM tests execute actual host spans and cover owned
context, bounds/invalid inputs, finite samples, reset/disposal/scene succession,
panel content and wheel handling. This is DOM/source-host verification, not a live
browser visual/FPS measurement. Browser Use is unavailable and user tabs remain
untouched. Stable delivery evidence, when completed, is recorded separately.
