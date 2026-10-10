# Exact Gravity-Body Boolean Visibility Candidate

Selected perf-web-release, base042b383a, NOT primary or public integration.
`shaders/webgpu/ray-intersections.js:gravityBodyOccludes` answers only whether
the existing body/terrain intersection is positive. An unmasked near OR far
sphere root greater than10mm proves blockage and avoids finding closer terrain.
If neither root qualifies, it uses the original complete terrain query and
strict `terrain.x > terrainExplicitRayMinT(ro)` predicate. Terrain root masking,
v1/v2 payload ownership, below-base valleys and all nearest-distance consumers
are unchanged. Do NOT use this boolean for finite light-distance bounds.
`ray-atmosphere.js:opticalDepthToSun` is the only switched caller. Bias, Sun
direction, optical-depth quadrature, scattering, clouds and sample counts stay
unchanged. This is not a LUT, quality cut or atmosphere realism fix.

## Checks

Contract test runs the actual boolean branch body with provider results over
root/mask/minimum/disabled-radius combinations; three original helper bodies
are SHA256 pinned. Equal roots cannot have different masks. Geometry is NOT
executed by this host policy test.
Codex Volta authored tools/gravity-occlusion-fixture.mjs and its tests, completed
and closed. Fixture embeds actual selected sphere/terrain/gravity helpers and
header constants, real storage payloads, injected camera accessors and CPU
analytic sphere/flat-rectangle expectations. Metadata and terrain are disjoint.
Existing primary glass-continuation-probe.exe ran NVIDIA RTX3060Ti/Vulkan:
sphere19/v1 24/v2 32 records PASS (six total reserved packet records,69 rays).
V2 false-only negative compiled and failed case3/night-near-1000 as expected.
V2 full readback: selected `.air-agents/gravity-v2-20261010-capture.json`.
These cover authored flat terrain, NOT arbitrary DEM or atmosphere integration.

Cursor review04cc18ab exit0/109.214s/no findings/edits/violations; worker and
selected source hashes independently match. Focused contract2/fixture5 PASS;
full968 PASS; build PASS; all11 active pass assemblies PASS. Eight pinned
reflection-emission hashes initially failed due intentional new helper/call;
tests now reconstruct only the exact original solar gate/remove exact new
helper/comment before comparing UNCHANGED golden hashes. Unrelated emission
changes remain rejected, rather than replacing the goldens with new output.
Fresh generated native atmosphere WGSL passed actual inferred Vulkan pipeline
compilation via existing transport-stage-probe.exe (module0.050s/pipeline2.659s).
This is NOT new native application compilation or production layout acceptance.

Reproduce GPU fixture: `node tools/gravity-occlusion-fixture.mjs . <fresh.json> v2`;
invoke primary existing glass-continuation-probe.exe with that JSON. Add
`--miss-control` for the expected failing control; files are create-new only.

## Runtime Status

SAME IAB2/tab19, fixed `qa=lake-surface`,12.5s waves, fixed camera/daylight,
GPUrefit opt-in/perf. Baseline app2f6453a5b9/character2dda4ec1ae all groups
ready16:31:44.202Z/errors[], GPU10.09/p9510.49,CPU6.30/p957.41,n120;
atmosphere0.39ms/direct5.18ms. This view does not reproduce the earlier costly
ordinary night atmosphere. Do not claim its timings close that workload.
Candidate built appc45a66fedf/character2dda4ec1ae dirty042b. SAME route, all groups
ready16:39:31.079Z/errors[]. GPU10.09/p9510.49ms,n120, CPU6.35/p957.91;
atmosphere0.46ms initially, later0.39ms. NO measured full-frame improvement.
270000 screenshot RGB channels sampled x470..1268/y180..628/step2 are byte-exact
against baseline (excludes changing HUDs). Not full-image/float-radiance proof.
This daylight view cannot accept performance of the costly night/orbit workload.
Keep candidate private; no public promotion based on this unchanged timing.
Browser adapter/internal resolution not re-established, no M4/native/100Hz gate.
Primary evidence directory: `.air-agents/evidence/gravity-occlusion-20261010/`.
