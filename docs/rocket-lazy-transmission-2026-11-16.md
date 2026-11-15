# Rocket Primary Transmission Admission

Working-branch candidate, not live accepted or deployed.

The reference eventually completed core preparation. Sanitized receipt:
`docs/evidence/rocket-live-core-ready-20261116.json`. The87,397-character
directMain API call finished in71533.2ms. Later glassMain calls took25501.5,
5167.4,66459.6,39865.8,11345.4ms; specularMain85,301chars took70342ms.
These are API wait durations, not isolated driver CPU time. This old receipt
has no stageId; do not retroactively label it using source size alone.

Core was ready, base reflections compiling and pair trace queued waiting for
active-image. Later UI showed base ready and pair Direct compiling. The view
was returned to menu through normal teardown; other tabs were untouched.
No job was restarted due to an observation timeout. Not settled full-scene FPS.

`env/browser/app.js::shouldUseLazyPrimaryTransmission` now admits dry mono
Rocket under the existing Earth policy rather than explicitly excluding it.
Capability checks and negative/unknown-demand fallback remain. Water, stereo,
comparison, precision QA and URL opt-out retain old admission. No WGSL,
material, terrain detail or root tolerance changed.

49 focused tests pass for policy, pipeline fingerprints, demand, publication,
cancellation, retry and topology guards. An outdated source-slice test now
executes current beginFrame(nextFrame,nextScene) guards with current defaults;
its transmission rejection assertions remain.

Next: re-enter the source QA Rocket after teardown, inspect stageId receipts
and demand, then compare completed image and timings. Visible transmission
must still request full Glass and publish only after completion. This does not
fix directMain compilation or certify FPS. Do not deploy before the live gate.
