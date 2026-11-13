# Observed-size Rocket solar history replay

## Result

Opt-in dry full-RHI replay completed in 332.497 seconds, exit 0, no GPU errors.
At 788x559, ABBAAB cohorts (12 warmup + 24 measured frames each) had canonical
medians 59.375616 / 59.310080 / 59.310080 ms and candidate medians
29.687808 / 29.622272 / 29.818880 ms. This is approximately 50% less GPU time
in this stationary reconstruction, NOT ordinary browser FPS acceptance.
All 72 measured candidate frames used completed history. Time/ticks advanced.
Displayed RGBA images matched exactly. Stored HDR maximum absolute difference
was 0.00006103515625, below the unchanged gate. Four camera-reset controls
were HDR-exact; they deliberately use canonical warmup, not moving reuse.

## Fidelity And Limits

Source observation: rocket-ordinary-profile-20261113/point-pair-ready-followup.json.
Camera/light settings and basis are restored from CPU F32 staging. Geometry,
physics and newly resident terrain remain authored/current data. Original F64
camera, streaming and temporal/post history cannot be reconstructed. Display
is 1576x1118, not original browser 1577x1119. Five sampled ideal ray directions
match exactly. Post-run coordinate audit finds camera residual
[0, -0.01849365234375, -0.10293960571289062] metres; body and height residuals zero.
This is not a completed original GPU frame replay or a live browser profile.

DirectLighting compiled in 95.851 seconds; SpecularLighting in 103.132 seconds.
Startup is NOT fixed. Defaults remain OFF; production is unchanged. Complete
scene/depth/resource-generation identity and moving-camera acceleration remain
open. Do not activate this path by assuming a game scene is static.

## Implementation And Evidence

Offline pass attribution (`tools/helpers/solar-history-cost-attribution.mjs`)
retains all six cohorts separately. First canonical cohort medians: atmosphere
30.146560 ms, direct tiled light 12.451840 ms, primary trace 11.534336 ms,
output 2.424832 ms, specular tiled light 2.162688 ms. Candidate atmosphere
0.131072 ms. Individual pass quantiles must NOT be summed into a frame estimate.
These timings do not isolate terrain traversal from atmospheric density work.
Independent review found no justified new exact moving schedule: prior global
gather and bounded cooperative schedules already exist and were cost-rejected
(see atmosphere-bounded-cooperative-result-2026-11-12.md). Do not implement
another equivalent split or relax history identity just to reuse moving pixels.
Next unfilled evidence is canonical same-view solar traversal versus density
cost, or a genuinely different acceleration structure with full coverage.

`tools/helpers/observed-rocket-view.mjs` restores the F32 pose before residency.
`tools/rocket-rhi-frame-gpu.mjs` admits the explicit observed-view flag and target.
`tools/helpers/output-hdr-capture.mjs` aligns odd-width HDR rows (6400 bytes).
Archive: `evidence/solar-history-observed-view-20261113/gpu.zip`, including raw
cohorts, HDR, source provenance, field, images and terminal owner receipt.
The executed driver snapshot predates the explicit near-ground exclusion;
the post-run coordinate audit is separately labelled and CPU-tested.
Verification: `node --test tests/solar-history-observed-view-evidence.test.mjs
tests/observed-rocket-view.test.mjs tests/output-hdr-capture.test.mjs
tests/rocket-rhi-frame-input.test.mjs`.
