# Staged point-sky producer and bounded indirect consumer

## Implementation

`rhi/webgpu-staged-point-sky-indirect.mjs` composes the existing five-stage
point-sky producer and ten-stage tiled indirect consumer in the same encoder.
`engine/render/point-sky-domain-input.mjs` owns the actual 124-float browser
frame, pads to 128 floats, validates its atmosphere/Sun/body/origin identity,
and copies the explicit trusted admission packet. The pure consistency check
now lives in `engine/render/sky-indirect-frame.mjs`, not RHI.

`rhi/webgpu-indirect-continuation.mjs` snapshots each borrowed field's 80-byte
domain into a slot-local buffer. Borrowed textures remain pinned until both
owners complete. Repeated submit returns the same completion promise. Partial
encoding requires discarding the entire encoder; capacity rejection before
producer encoding can retain the exact path. Policy rejection always uses the
exact transport, never black or omitted indirect lighting.

The additive `createWithSky` browser factory shares the central Pro compiler
and its existing clear/dry surface-bank guard. Callback identity is pinned at
preparation; the final RHI upload passes the descriptor and distance alongside
the frame. No scene activates this route by default. Existing legacy 128-only
interfaces are not silently repaired by the new adapter.

## Actual GPU Evidence

The guarded `admittedsky-staged-field-frame-1` run used retained current-Earth
512x320 primary G-buffers on the NVIDIA adapter, with an experimental 32-metre
field policy and Sun at 75 degrees. Six alternating measured pairs followed
one warm pair. Median exact indirect cost: **34.897920 ms**; complete field
producer plus tiled consumer: **28.442624 ms**, about **18.5% lower**.
This includes field production but reuses geometry after warm-up. It is not
ordinary game FPS, dynamic-camera performance or cold compilation evidence.

Every output was poisoned and read back. Indirect-only image relative L1 error
was 0.000100925 (0.0101%); maximum channel-relative error with 0.01 HDR floor
was 0.00258844 (0.259%). Floor, house and other groups separately passed the
predeclared 2% L1 / 5% maximum budget. A rejected policy reproduced exact bytes.
The output has zero base RGB, so direct illumination cannot dilute this error.

That first run predates fixes for policy callback mutation, duplicate submit
promise identity and retained-input coherence checks. Its executed sources
must remain historical, not replaced with the later implementation.

The changed `admittedsky-staged-field-affinity-1` workload passed two same-camera
512x320 views in one 1024x320 target and one encoder, with distinct 75/15-degree
Suns. Each field matches its own exact-reference crop within the image budget;
tables differ, original caller packets are mutated then cleared before submit,
and slot/geometry reuse and final retirement are checked. This qualifies the
ownership fixes, not cross-encoder overlap, VR, native parity or new timings.
Both reports record executionPassed/accuracyPassed and zero GPU errors.

Permanent evidence: `docs/evidence/staged-sky-indirect-20261109/index.json` and
its README retain both executed generations, 41 local gzip blobs and 29
authenticated sibling reuses. `tests/staged-sky-evidence.test.mjs` independently
reconstructs raw F16 image errors, timestamp medians, view crops and negative
corruption controls. Neither archived generation is silently repinned to later
repository source.

`tools/helpers/retained-indirect-gpu-inputs.mjs` now checks archived primary
frame (only explicit Sun edits allowed), trace source, contracts, geometry
buffers and exact F64 origin before allocating. The workload has a 100-second
device watchdog in addition to the external bounded-process wrapper.

## Limits And Next Gate

The 32-metre policy is an experimental sampled domain, not a proof that every
receiver in that ball admits interpolation. Three previous floor witnesses
cannot certify a whole volume. Do not enable production caching from these
numbers alone. Cost remains far above a 100-FPS budget; the exact fallback and
field root stages also still compile in seconds on this adapter.

Next work must reduce actual sky/body-query work and establish conservative
spatial admission, then verify the real frontend image, camera motion and frame
cost. Ordinary Browser Use is unavailable; no browser image/FPS acceptance,
native activation or production deployment is claimed here. The full goal in
`platform-parity-goal.md` remains active and incomplete.

## Integration Checks

Final full Node run: 5806 tests, 5768 pass, 38 skip, zero failures, 148.525 s.
Assembly validation passed (not GPU compilation). Web build completed in
242.7 s with `app.a7da221480.js`, `character.b3824b5d4d.js` and
`styles.be87a848e6.css` from dirty `a6c3b42fe`; local dist output only, not a
new LAN/public receipt. Offline native `gl-native` check passed in 35.62 s
with existing warnings; this is Naga/type validation, not native execution.
The historical function-move evidence assertion uses strict hashes of both
files and exact reconstruction of the old bytes, with tamper controls.
After that full run, one archive-only zero-base assertion was added: all seven
focused evidence tests passed. Both authenticated bases have zero RGB and
alpha 7.25; the raw reports and blobs were not repacked or repinned.
