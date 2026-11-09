# Local Fog Frame Precision

The gradient/path-integral boundary already exists in
`engine/world/local-fog-volume.mjs` and shared
`shaders/webgpu/local-fog-volume.mjs`. Leaving clears outward views gradually;
an outside camera looking back through the forest still sees extinction.
The existing walking-out regression checks this continuously at 0.25m steps.

Browser `rhi/webgpu-local-fog.mjs` now uses the pure 128-byte packet builder
`engine/render/local-fog-frame.mjs`. Compute `(renderOrigin - fogCenter) + camPos`
before projection/F32 conversion, never `renderOrigin + camPos - fogCenter`.
The corresponding static forest mesh uses `(anchor - renderOrigin) - camPos`.
At a 1e15m anchor, the old addition erases a 1cm camera offset even in F64;
tests require exact equality to the origin-rebased packet/model.

Packet validation rejects invalid FOV, nonorthonormal camera axes, invalid
radiance and overflowing viewport coordinates before any fog scratch allocation
or GPU writes. Integer rectangle words are not checked as float values.
Projection, source radiance and resource-free extinction WGSL are unchanged.

Independent review found that resizing scratch during encoding scheduled a
queue fence before the commands using the old texture had been submitted.
The fog owner now tracks its pending encoder explicitly. `afterSubmit` and
`discard` release replaced textures through the queue fence only after that
encoder is submitted or discarded. `beginFrame` cannot recycle uniform slots
with an unsubmitted encoder; disposal requires explicit discard first.
The browser RHI calls those hooks on submit, submit failure, abort and close.
The delayed-submit resize mock verifies old scratch stays alive across an
event-loop turn before submission, and until the post-submit fence resolves.
Wrong-encoder operations reject. This is lifetime unit coverage, not GPU fault
injection or a measurement of actual resize behavior in an ordinary browser.
The regression also asserts zero queue-fence requests before submit/discard;
an unresolved mock fence alone would not expose the original early request.

The first complete run after lifecycle wiring exposed 14 extracted-RHI fixture
failures: their isolated VM contexts omitted newly referenced `frameSubmitted`
or `localFogPass`. Contexts now model those actual closure variables; no runtime
guard or existing assertion was removed. A new extracted-RHI test verifies fog
hooks on actual submit, submit failure and explicit abort.

Historical point-sky evidence is preserved: its helper reverses only the exact
fog lifecycle additions, with both new and previous full-source hashes pinned.
No archived runtime bytes or historical GPU qualification were repinned.

Final complete Node suite: 5704 passed, 38 skipped, zero failed, 123.014s
(`.fog-frame-lifecycle-qualified-node-20261109.log`, process session33835 exit0).
Standard shader assembly also passes; this is not runtime shader compilation.
Independent review found no remaining implementation blockers in the packet
builder or lifecycle wiring. The review's fence-test gap was repaired with the
explicit zero-before-submit fence-call assertion before the final full run.

Web build session81063 exit0, 140.8s: `app.7e1ecdb00d.js`,
`character.057b62a7d8.js`, `styles.be87a848e6.css`; revision efeb32bd0 with
local changes. This proves bundle construction only. Existing LAN/public
hosting was not changed or requalified; no production deployment this turn.

This is browser host arithmetic/validation coverage, not a new GPU image,
FPS improvement, native astronomical-position guarantee or production release.
Constant incident radiance remains an approximation: shadowed volumetric
lighting and multiple scattering are not implemented by this change.
