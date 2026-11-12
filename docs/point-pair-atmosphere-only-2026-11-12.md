# Atmosphere-only parent elision: frozen protocol

This is a causally different candidate from the rejected nine-pipeline run in
`point-pair-full-rhi-2026-11-11.md`: transform ONLY the observed atmosphereMain
pipeline. All other pipeline objects remain canonical. This reduces the changed
execution/compilation set; it does not establish why the old warm-frame and
same-role stability gates failed. No unchanged full-nine-pipeline retry.

Use the same selected c458166de source checkout, actual near-ground Rocket v4
actor/camera payload and authored UI lighting. The delivered1e-4 atmosphere
admission budget stays active. No geometry, caps, source formulas, output effects,
renderer resolution or other candidate changes. Shared explicit bindings/layouts.

Entry-point selection is copied/immutable and strict: only ['atmosphereMain'].
Missing selected pipelines fail preparation. Enabled manifests/runtime/settings/
each paired-state report explicitly record the subset; verifier requires exactly
one affected/executed atmosphere pipeline and rejects relabeled old evidence.
Default helper behavior/report shape is unchanged. Candidate remains QA-only.

Keep ALL original schema3 image and cost gates: twelve states (three ordinary
views plus Sun10/0/-5 across three views), ABBAAB,8warm/32measured per cohort;
phase-matched final display and stored HDR exact, first-frame replay exact;
all-state median/P95 ratios<=1.05, warm and same-role comparability gates intact;
at least10% whole-frame median improvement for Sun0/horizon. No relaxing gates
after capture, treating component medians as FPS, or automatic retry on failure.

23focused tests pass, including immutable selected-pipeline behavior, original
nine-pipeline rejection preservation and negative relabeling controls. No GPU
qualification or runtime/native/browser acceptance at protocol creation.

Run with existing full-RHI runner and explicit flags:
AIR_ROCKET_NEAR_GROUND/UI_LIGHTING/CAMERA_RESIDENCY/VIEW_SWEEP/SUN_SWEEP=1,
AIR_ROCKET_ATMOSPHERE_BUDGET/ATMOSPHERE_FRAME_PAIR/POINT_PAIR_ELISION=1,
AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY=1. All other QA variants off.
Output `.air-agents/point-pair-atmosphere-only-full-20261112`.
Verify using `tools/point-pair-rhi-evidence.mjs`; process exit0 alone is not
acceptance. One serialized GPU owner; no browser tab or security changes.

Independent integration review found actorContext could silently truncate the
workload if combined with this mode. Runner now rejects that combination before
GPU work; evidence reader independently rejects its settings marker. Eight
runner/evidence tests pass, preserving the old rejected outcome. The live run
explicitly started AIR_RELIEF_ACTOR_CONTEXT=0 and its retained input settings
confirm the marker is absent; no restart or change to that workload is needed.

## Result: Not Admitted

Child22004 terminated0 after454.506s, no deadline/GPU errors. Exactly one
atmosphere pipeline used both roles (1626canonical/1884candidate sets). All144
phase-matched display captures and144 stored HDR captures remain exact.
Candidate pipeline preparation API operation15.466s is not a cold-start result.

Sun0/horizon whole-frame median98.435072->64.880640ms (-34.09%); P95
109.248512->74.317824ms. Nine states pass all original gates. Three FAIL:
- sun10/sky warm maximum ratio1.087912 (>1.05).
- sun0/ground P95 ratio1.055556 (>1.05).
- sun-5/horizon same-role candidate median spread1.054545 (>1.05).

Full acceptance is false despite exact images and a material horizon gain.
Keep OFF/no deployment/no unchanged retry or threshold adjustment. These
frozen512x320 offscreen timings are not ordinary browser FPS or native parity.
Independent failure attribution is pending; small overruns are not automatically
noise, clocks or an implementation-caused slowdown without evidence.

Archive `evidence/point-pair-atmosphere-only-20261112`:17868840bytes,
SHA2560f635be1eaeb03278f917fc48342984cd8294716b854b8549251a441e750b579.
It contains521files/101unique blobs and is independently replay-validated before
writing. Offline tests re-read source/layout/execution/image/HDR/cost evidence
and preserve the rejected outcome plus negative subset-identity controls.

Independent timeline review (zero-based cohort/frame): Sun10/sky candidateC1/F0
6.488064ms vs canonical maximum5.963776ms; trace1.572864vs.917504ms while output
is identical.720896ms. Candidate atmosphere witness.065536ms. Sun0/ground P95
witnessC1/F39 is3.735552ms; Specular1.179648/output1.114112ms and atmosphere
.196608ms (also every candidate steady cohort median). Sun-5/horizon candidate
cohort medians15.204352/15.204352/14.417920ms, with Direct medians8.323072/
8.323072/7.208960ms while atmosphere remains.131072ms across all three.
Thus excursions appear mainly in unchanged passes; cause/cross-pass interaction
is NOT established. Timestamp quantum.065536ms limits tiny-pass attribution.
These observations diagnose the rejection, not grounds to waive original gates.
