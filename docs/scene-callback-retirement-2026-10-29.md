# Scene Callback Retirement

Demo-hardening release scope: `env/browser/app.js` routes its 86 event
registrations through `listenScene` and the scene AbortController. Capture and
passive options are preserved. Menu exit unregisters scene keyboard, mouse,
touch, settings, resize and language listeners; late registrations are rejected.
Document settings/menu ownership and the menu-only bootstrap stay separate.

Render scheduling retains nullable handles, cancels on close, releases ownership
before callbacks and rejects late delivery. Handle zero is valid. The renderer
checks close before cloud-status UI updates. No shader, simulation or quality
setting changes are included.

`tests/ground-scene-teardown.test.mjs` executes the actual host lifecycle with
real EventTarget/AbortSignal removal, frame/timer cancellation, late callbacks,
live rescheduling, pending renderer/physics and terrain-owner disposal. Existing
geographic retry, camera toggle, shadow selection and restored-water tests keep
their behavior checks through the new registration seam.

Development source review found no concrete regression; its diagnostic GPU-burst
rejection-after-close test was extended. That diagnostic host is deliberately
NOT introduced into this production release. Development suite: 2399 PASS,
33 skipped, 2432 total, zero failures. Clean release and runtime evidence must
be recorded separately; this is not an FPS/cold-compilation improvement claim.

This does not cancel compilation inside the driver, implement soft navigation,
reuse the WebGPU device across document reloads or wire the standalone pipeline
cache. Those remain separate work. Full platform-parity goal remains open.
