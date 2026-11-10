# Rejected Specular Compiler Splits

## Decision

Neither candidate is admitted to ordinary browser/native rendering. Pure
transforms live ONLY in `tools/candidates/specular-solar-splits.mjs`; ordinary
`shaders/webgpu/ray-lighting-stage-builder.js` is byte-identical to803688da.
No extra production passes, settings, bindings, frame buffers or shader ABI.
Do not repeat these completed compiler trials or describe them as speedups.

## Methods And Invariants

`splitSpecularSolarVisibility` extracts the canonical solar visibility prefix
from `shadeSolarInternal`, retaining emission/day/normal/shadow guards and
Specular leaf shadow flags. Visibility occupies existing padding at byte148;
all old members keep offsets, leaf stride176, full record1024, compact384.
Capacity/eligibility/tile/Z-lane guards are preserved. Solar color reads the
stored scalar and retains cloud modulation and Beer attenuation.

`splitSpecularSkyStage` then moves only miss radiance to a separate stage.
Water sky remains unattenuated there and gets Beer attenuation exactly once
in solar color; opaque/unshaded leaves retain original branches. Visibility
WGSL remains byte-identical between six/seven-stage trials, so it was NOT
compiled again for the latter. Stagers create test-only files without a new
server, game rebuild, browser tab or native restart.

## Real GPU Evidence

Same existing Browser3 tab, trusted HTTPS, exact production layouts/sources,
maxSpheres32/worldGeometry=true/primaryWater=false/lineLighting=false/
globalRelief=true/cloudTransport=false. Real terrain helpers were retained.

| Candidate | Measured Module Costs | Sum |
| --- | --- | --- |
| Six stages | visibility35.7587s + solar/sky113.9825s |149.7412s |
| Seven stages | same visibility35.7587s + sky97.2146s + solar8.7432s |141.7165s |

Recent ordinary original solar costs133.603s,134.622s, earlier169.165s. Driver
cache/clocks/foreground were not controlled; these are not paired statistical
benchmarks. The new splits do NOT demonstrate a reliable total improvement,
so no promotion. Source shrink alone is not a successful optimization.
The sky closure dominates the seven-stage residual, while solar color alone
is8.7432s; this changes the next implementation target, not the feature scope.

Both real GPU numeric comparisons pass42pixels/168RGBAcomponents with maximum
error0. Six and seven respective stage-omission controls are all detected,
including partial tiles and reused poisoned scratch. These fixtures use actual
stage/leaf/shading bodies with deterministic geometry/visibility inputs. They
are NOT real terrain-light equivalence, full scene images or wet multi-leaf
GPU acceptance. Full/wet+compact and clear/full-cloud sources pass Naga.
Errors[] for both actual compiler trials.

Raw UI evidence: `docs/evidence/specular-solar-visibility-2026-10-27/`.
Reproduce only when a changed implementation justifies it:
`node tools/stage-specular-solar-visibility-qa.mjs [--sky]`;
numeric `/tests/specular-compact-gpu.html?solarVisibility=1`;
cost `/tests/production-compile-gpu.html?profile=specular-visibility` or
`?profile=specular-sky-visibility`. The sky profile deliberately excludes the
identical already-measured visibility module; include its cost in totals.

Isolation into tools was checked against the exact staged/measured sources:

| Module | Bytes | SHA256 |
| --- | --- | --- |
| visibility |72027|fdc8aebc2f7bb0d6af11c68bdccd221349140455340222dd5cb8c1074f620fe0|
| six-stage color |72989|dc70ea211f5f9fafae73b7f69352df83013357cb97fefeda46b284f768e499e6|
| sky |69417|0fbd1ccdd173502bd97d2a3e8d0f099fe426585251d49488d7bf7a76bca9522f|
| seven-stage color |61674|12df1ad298f91ca27553fd7708d5d13b7f9f7629333163a316ab16b5ae065b26|

Codex Lorentz independently reviewed visibility/ABI/tile guards with no concrete
finding; source-only review, agent closed before the later sky experiment.
Focused final isolated Node/Naga19PASS. Final post-isolation full run:
2137total/2136PASS/1skip/0fail,51.382s with actual Naga. Ordinary pass assembly
passes. No game rebuild was needed: runtime shader factory/source is unchanged,
only explicit QA tools were staged. This is not native pipeline acceptance.

## Next Action And Remaining Goal

The original next action (cooperative compact secondary-sky quadrature) is
SUPERSEDED, not an untried implementation opportunity. Read
`docs/specular-cooperative-sky-2026-10-28.md` before proposing that path:
four-ray combined/split variants failed D3D12 allocation or NVIDIA Vulkan
compilation/device loss; the one-ray segment variant also failed. The earlier
primary-atmosphere qualification does not qualify these secondary closures.
Do not reconstruct their callbacks, alter lane counts, or rerun compilation
without a concrete new compiler/algorithm explanation.

Current published-source attribution is recorded in
`docs/planet-rgb-profile-2026-11-10.md`. It identifies costly stages, not a newly
accepted optimization. A replacement must be materially different from the
closed scalar splits, cooperative variants and local-statistics cache, retain
transport/geometry quality, and pass complete producer-inclusive paired cost
checks before promotion. No smaller source or larger stage count is itself a
performance result.

All original image/startup/FPS/native/public, planetary terrain/photo coverage,
water/physics/VR/Rocket and other full-goal gates remain OPEN. No game build,
main promotion, deployment or Telegram message was produced by these trials.
