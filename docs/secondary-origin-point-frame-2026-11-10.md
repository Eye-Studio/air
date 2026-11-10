# Secondary Origin: Real Point Frame And Glass Segments

## Completed Dry-Core Qualification

`AIR_SECONDARY_SKY_ORIGIN=1` in `tools/regional-reflection-frame-gpu.mjs` compares
the published298604ea7 source with corrected Specular sky in the same process.
Real shared-loader single-point-v3/fusion inputs,4m resident terrain and a
512x320 geographic close camera are preserved. Dry Direct stays byte-identical:
its secondary water path is not needed in this cohort. This is not activation
in ordinary RHI/native or an attempt to call the full project goal complete.

Owned child19856/session20782 exited0 in102.605s, zero GPU errors. Both resident
and relief-only cohorts have three immediate captures/variant plus queued
final readbacks.84 independent self-repeat buffer comparisons pass, and10
cross-variant first-buffer comparisons prove unchanged Gbuffer0..3/litColor4.
Self-repeat ties all other captured primary/base buffers to those anchors.

Bindings5/9 are NOT immutable base lighting:5 is final atmospheric fxColor,
9 is reflected fxTemp feeding it. Corrected RGB changes2337half words in both
for resident and2335for relief-only; optical-distance/opacity alpha is exact.
The linear-HDR previews were inspected; they are a frozen core without actor,
real material atlas, GI, DOF/history/post or ordinary UI, not game screenshots.

All512 raw timestamp records are independently decoded.64 balanced pairs per
cohort/variant exclude16warmups, retain48per mode; four tiles produce23profiled
passes. Grouped medians:

| Terrain | Published | Corrected | Ratio |
| --- | ---: | ---: | ---: |
| Resident |15.335424ms|15.695872ms|1.023504|
| Relief-only |14.942208ms|15.335424ms|1.026316|

This is a2.35-2.63% COST INCREASE for a physical correction, within the declared
5%regression budget. It is NOT a performance improvement or game FPS result.
Shader compilation observations are not universal NVIDIA startup acceptance.

Archive `docs/evidence/secondary-origin-point-frame-20261110/gpu.zip`:
32360754bytes, SHA256
`3ee7b3625fe087226eef6c1df67094a248c28d814fbba9f14ce9aa5703b60083`.
`tools/pack-secondary-origin-frame-evidence.mjs` authenticates source transforms,
schema, raw buffers, alpha preservation, intentional changes and timing. It
rejects rehashed base-light substitutions. Paired timing validation is shared
with the earlier statistics evidence via `tools/helpers/paired-profile-evidence.mjs`.

## Glass Finite Segments

`shaders/webgpu/secondary-path-atmosphere.mjs` is a separate OFF/default-unwired
post-assembly correction paired with origin-aware sky. Finite air composition
uses `leg.ro`/`ro`, never the camera or cumulative `behindDist`. Resolved sky
misses skip this finite composition because sky already integrated the visible
air interval. Finite transmission re-resolve keeps its updated hit distance.
Existing applyAtm/skipAtm, reflection/gravity exception,50m bypass, Beer/Fresnel
and leaf/leg weights remain unchanged. Those legacy approximations are not
claimed physically perfect by this change.

Actual Glass Compose uses `continuationComposeStoredLeg`, not the earlier
value-parameter helper. Its dry compact ABI stores `leaf.hit` instead of a
`resolved` member; both variants are handled without adding fields or bindings.
Initial tests caught the otherwise-vacuous no-op transform, then Naga caught
the wrong compact member. The final full/compact864control matrix executes the
actual guard expressions; actual wet/dry transport modules validate with Naga.
This is NOT numerical GPU execution of complete glass/water scenes.
Independent Franklin source review confirmed segment ownership and was closed.

## Diagnostic Corrections, Not Renderer Failures

First two frame attempts2496/7120 FAILED the diagnostic's incorrect assertion
that final fxColor5 was base lighting. Gbuffer/lit base were not the problem;
the second attempt also retained byte-identical Direct sources. One structural Buffer diff reached about25.5GiB
working set; only the verified owned child7120 was stopped. Chrome was untouched.
`tools/helpers/gpu-buffer-equality.mjs` now reports bounded byte offset/hash/
length diagnostics, not a multi-megabyte structural diff. Dense2MiB tests bound
error text and prove the error retains booleans, not the GPU payloads.

Third attempt13984 FAILED because deferred final images of both variants shared
the same readback buffers: the later copy overwrote the earlier variant before
its map. `tools/helpers/capture-readbacks.mjs` gives deferred images distinct
allocations; immediate/imageless captures retain cheap reuse. Tests prove two
different deferred copies survive. No tolerance or image equivalence gate was
weakened to accept the overwritten data.

This also limits earlier statistics A/B receipts: their queued final per-variant
images are NOT independent ownership witnesses (the aliased results happened
to be identical). Their immediate captures and distinct raw timing readbacks
remain valid; rejected cost decisions are unchanged. Old archives/pins were NOT
rewritten. Single-variant queued profiles do not have this cross-variant alias.
The successful owned-readback run above supersedes only this diagnostic gap.

Next: real glass/water numerical image and segment validation plus browser/native
host integration/visual acceptance. Published298604ea7 and the user's daytime
stars report remain unchanged. Do not rerun the completed dry-core comparison
or repeat the three fixed diagnostic failures without a new reason.

Final root `npm test` with concurrency4:6654tests,6616PASS/38skipped/0fail,
293.759s. Session65014 terminal0. Focused13PASS included both current and older
paired capsules, actual Naga and bounded diagnostic rejection. No Cargo/native
generation occurred; all owned GPU/test/worker handles are terminal. The
published application remains298604ea7; this checkpoint is not a new deploy.
