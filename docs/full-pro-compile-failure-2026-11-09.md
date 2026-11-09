# Full Pro admission blocked by cold compilation

## Attempt And Decision

Previous goal turn was PROGRESS:02e438113 integrated explicit game demand and
settings with CPU validation. This turn attempted the next GPU gate instead of
repeating the already accepted isolated indirect branch.

`tools/reconstructed-indirect-host-motion-gpu.mjs` gained an explicit `full-pro`
mode. It requests the actual complete dry-Earth Pro plan: trace, Direct,
Specular, glossy-copy, indirect, atmosphere, output. Glossy scattering, water
and clouds are explicitly off. The same demand controller switches exact and
reconstructed techniques. Separate actor, post/presentation and ordinary
browser timing are outside this test, not claimed absent from the game.

Owned GPU session5792 is TERMINAL exit1. The configured240s watchdog requested
device destruction during compilation; a native compile may finish after that
deadline because WebGPU cannot cancel it. No frame, image or timestamp result
was produced. The final `assert.ok(captured)` was secondary: the demand owner
could not start after the watchdog closed the device. It is not proof that the
reconstruction factory itself failed. Do not promote this as GPU acceptance.

Retained compiler log (milliseconds, not GPU execution time):

| Module | Elapsed ms |
| --- | ---: |
| trace |12712|
| directPrepare |76556|
| atmosphere |25032|
| directLighting |54123|
| directSolarVisibility |36643|

Later completion lines after watchdog closure do not qualify those pipelines.
The actual adapter/backend, entry descriptors, diagnostics, WGSL, scene buffers,
executed host sources and complete terminal log are retained. These are Dawn
D3D12 compiler observations, not ordinary Chrome startup or scene FPS numbers.
No unchanged second GPU run was started.

## Durable Failure Evidence

`docs/evidence/full-pro-compile-failure-20261109/` contains54 unique lossless
gzip blobs,10720504stored bytes. The packer authenticates the original executed
host snapshot (not today's later fixes), exact artifact inventory, deadline,
entrypoints and reported compiler durations. It rejects added success/frame/
timestamp artifacts. Tests reauthenticate corrupted files so valid SHA hashes
cannot turn this failed run into a successful one. Archive presence is mandatory
for those tests; they do not silently skip or use a private scratch directory.

Commands:

```text
node tools/pack-full-pro-compile-failure.mjs .air-agents/reconstructed-full-pro-20261109 .reconstructed-full-pro-20261109.log docs/evidence/full-pro-compile-failure-20261109
node --test tests/full-pro-compile-failure.test.mjs tests/full-pro-probe-samples.test.mjs tests/reconstructed-host-motion-evidence.test.mjs
```

The second command passes13tests. The first is a one-time immutable archive
operation; do not rerun into the existing destination.
Full Node66718 exited0:5939tests/5900pass/39skip/0fail131.066s. Independent
review found no blocking issues in the final archive/probe corrections. Worker
Euclid is closed; associated GPU/Node handles are terminal. Canonical skills
were refreshed explicitly with `-Update`. No web build or Cargo check was
repeated for this tools/evidence-only change; prior game build remains the
unchanged02e438113 integration, not a new runtime or production receipt.

## Probe Fixes Not Executed By This Attempt

Independent review found that the old zero-base indirect-only oracle was not
valid for full-Pro's nonzero direct/reflection base. Current probe source now
compares composed samples with an explicit F16 rounding guard, independently
poisons/reloads candidate G-buffers, checks candidate primary hits, saves final
scene images, and reports energy/L1/max error. Its2% global energy guard is
structural, not a perceptual-quality criterion. Once-per-camera exact-first
timings remain diagnostic, not a warmed/alternating benchmark or FPS claim.

New post-deadline compiler-admission checks stop further leaf work after a
started driver compile settles. Failure reports retain partial compiler state.
Those changes have syntax/unit qualification only. They were not executed by
session5792 and must not replace its archived host source or be called GPU fixes.
Production renderer/shaders/defaults were not changed in this checkpoint.

## Next Acceptance Work

Prior isolated indirect savings cannot establish whole-game performance when
the complete core cannot reach its first frame within this test's budget.
Address the measured large compiler roots before repeating full-Pro admission.
For example, directPrepare's actual entry primarily owns sky-miss evaluation;
its source calls `getPrimarySkyColorFromProMiss`, which includes per-view Sun
visibility/transmittance as well as per-ray atmosphere. Exact per-view factoring
is a candidate, not a proven cause or implemented fix. Merely moving both sky
integrals into atmosphere was previously rejected for cold-compile regression;
do not repeat that old approach unchanged. Preserve light energy, occlusion,
F64-origin contracts and all existing feature toggles.

Full scene image, temporal quality, moving-light/resize behavior and normal
browser CPU/GPU/FPS remain OPEN. No deployment or default promotion was made.
The full original goal remains active, including native/mobile/XR, terrain,
water, fog, optics and shared-source architecture.
