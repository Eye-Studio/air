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
