# Explicit Cloud Transport Capability

## Implementation

`shaders/webgpu/ray-clouds.js` accepts a strict boolean cloudTransport, default
true. True/default returns the unchanged full module. False emits canonical
zero cloudDensityAt/cloudOpticalDepth/integrateClouds stubs, matching the full
module's disabled-cloud early exits. Clear-air integration and terrain roots
are not simplified. No new shader pass, resource, buffer or frame ABI is added.

`ray-pass-manifest.js` forwards the capability through BOTH sky chunk lists.
`rhi/webgpu-pro-pipelines.js` forwards it to all continuation graphs and atomic
passes. `rhi/webgpu.js` accepts the same default-true capability and rejects an
enabled cloud layer BEFORE frame mutation/encoder creation if the selected
profile excludes clouds. This must not silently drop an enabled feature.

The ordinary game does NOT select false yet; its default continues to include
clouds. Native ordinary profiles also retain full transport. This checkpoint
adds an actual shared shader/RHI contract, not automatic startup specialization
or completed browser/native scheduling parity.

## Actual Compiler Evidence

The previous header-cache job is terminal:279.180s candidate/217.335s oracle.
Dynamic12x4 loop bounds also failed the cost gate:258.831s Direct prepare and
115.862s atmosphere. Both remain test-only/off; do not repeat those jobs.

`tools/stage-clear-clouds-qa.mjs` emits the exact manifest-generated clear-cloud
dry-world modules, retaining globalRelief=true and the ordinary496byte frame.
The same existing HTTPS4173/tab1570324445 executed
`/tests/production-compile-gpu.html?profile=clear-clouds`:

| Module | Bytes | Semantic | Total Pipeline Creation |
| --- | ---: | ---: | ---: |
| Direct prepare |71483|41.8ms|86343.3ms|
| Atmosphere |63240|12.8ms|20228.1ms|

GPU errors[]. This is a useful direction relative to observed full-cloud costs,
NOT a controlled A/B, universal compiler guarantee, ordinary first-frame time,
FPS measurement or proof that86seconds is acceptable. Driver cache, foreground
and clocks are uncontrolled. Evidence:
`docs/evidence/clear-cloud-capability-2026-10-27/production.txt`.

## Verification

`tests/cloud-transport-capability.test.mjs` checks strict admission, default=true
source identity, removed cloud noise graph, retained air/terrain, unchanged
transport manifests/ABI and actual RHI pre-mutation rejection. Optional native
Naga checks execute every clear Direct/Glass/Specular/Glossy stage + atmosphere,
and reject malformed WGSL. It does not execute native GPU pipelines.

`native/src/bin/wgsl-validate.rs` is a bounded4MiB stdin Naga24 validator using
the repository's pinned/patched Naga. It creates no GPU/window/files. Naga was
previously only a build dependency; the initial CLI build exposed that missing
direct dependency, corrected explicitly. No package/version was downloaded.

```powershell
cargo build --offline --manifest-path native/Cargo.toml --bin wgsl-validate
$env:AIR_WGSL_VALIDATOR = (Resolve-Path native/target/debug/wgsl-validate.exe).Path
npm test
```

Initial full suite exposed six test harnesses with incomplete lexical frame
contexts or exact old argument lists. Their default-true capability context and
forwarding expectations were updated; assertions were not removed. Focused45
tests with actual Naga passed. Final suite2093total/2092pass/1skip/0fail44.371s.
Normal shader assembly passes with unchanged full module sizes. Build/native
check results are recorded in the current handoff after completion.
Final native gl-native check9.96s/52existing warnings PASS. Web build127.1s,
dirty base83ea2d16/app.29bcb7398b.js/character.49fa8562a6.js,
built2026-10-27T18:16:26.057Z. Actual trusted HTTPS build-info matches; this is
not a clean/public release. Existing tab was returned to fresh game MENU after
all GPU probes completed; no scene was started or native window restarted.

## Next Acceptance Gate

Do NOT simply set false on ordinary Earth: users can enable clouds at runtime.
Add a safe capability upgrade/scheduler first. It must compile full variants
through ONE compiler queue, retain the visible clear frame while pending, label
the feature pending, publish a coherent bank only at frame boundaries, preserve
all view/relief/transport resources and drain old/new jobs before device destroy.
Current RHI correctly rejects such a frame instead of pretending success.

Then verify ordinary image with clouds OFF/ON/OFF, console/GPU errors, teardown,
actual total startup and foreground CPU/GPU frame cost on browser/native. Public
promotion still requires source/release-scope and website checks; no deployment
or Telegram was sent by this checkpoint. Full original goal remains ACTIVE.
