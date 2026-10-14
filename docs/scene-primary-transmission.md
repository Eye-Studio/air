# Scene-demand primary transmission

## Implementation

Browser-only candidate based on published 70d6544e. `env/browser/app.js`
derives `primaryTransmission` from orbitalRing/waterBodies, not scene names.
`rhi/webgpu.js` defaults unspecified hosts to true, validates the boolean and
rejects later world/water topology before encoding when the capability is false.
`rhi/webgpu-pro-pipelines.js` excludes only logical glass from compilation,
readiness, bind groups and dispatch; explicit glass/stage admission also fails.
The omitted stages are glassPrepare, glassExpand, glassLighting, glassCompose.
Native and shared WGSL algorithms are unchanged.

Opaque specular does not consume the skipped glass scratch. Glossy writes fresh
scratch before indirect reads it. Atmosphere remains: it also implements lamp
glow in the laboratory. Secondary reflection/refraction is not disabled.

## Reproduction and evidence

Loopback-only `qa=lab-front&framePerf=1&primaryTransmission=full` forces the
original chain; omit primaryTransmission for scene demand. This override can
only enable transmission, never disable required ring/water, and is ignored
outside recognized loopback QA. Keep source, camera, time, pose and settings
identical; compare full / demand / full, exiting through ordinary Menu.

2026-10-15 actual Chrome WebGPU A/B/A2 on unchanged app.832c6e7658.js:
all required stages ready, captured errors empty, all three Menu exits passed.
B compiled zero glass stages; A2 compiled all four. Console history spans
navigations: count only after the LAST '[WebGPU] compiling trace' for each boot.
1280x720 output, internal640x360, ray solver, reflections/shadows enabled,
AA/DOF/motion blur off. Outside four UI rectangles, 687550 RGB pixels matched
exactly for both A/B and A2/B. Temporary viewport override was then reset.
Raw local evidence: .air-agents/scene-demand-{A,B,A2}-1280-20261015.json/png
in the primary workspace, not packaged game assets.

Full source suite: 956 total / 955 pass / 0 fail / 1 skip. Assembly validator
and web build passed. Tests in tests/scene-primary-transmission.test.mjs cover
factory admission, defaults, malformed options, topology and QA wiring.
Bounded Cursor review aec36435 found no actionable source issue; it did not
perform GPU verification. QA override was added after that review.

## Limits and release gate

This is not generic material discovery: current analytic ring is coupled to a
nonzero planetary radius, so false is conservatively limited to no-world,
no-water scenes. Future dynamic topology needs renderer recreation or a real
capability graph. Native parity, HDR readback, animation, VR and M4 are untested.

Timing is confounded by focus/scheduling/concurrent scenes. A GPU94.93ms later
fell to11.76ms; B9.70ms had44.88ms p95; A2 was13.50ms/p9541.80ms. CPU and RAF
also vary heavily. Do not claim a 95-to10ms speedup or100Hz. Compilation still
takes minutes. Functional omission/image checks pass; performance release gate
remains open. Keep this candidate separate from unrelated renderer experiments.
