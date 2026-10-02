# Shared Glass Control Frames

The game-layer `engine/game/glass-control-frame.mjs` prepares motion packets
without committing speculative poses. The browser host consumes it instead of
authoring physics inside its frame handler. Hosts remain responsible for input,
queueing, GPU feedback and presentation. This is source integration, not native
glass-scene parity or browser runtime acceptance.

Preparation accepts positive elapsed time, divides it into at most sixteen
substeps bounded by the authored fixedStep, clones vessel state, and returns
independent Float32Array packets. Invalid/late-failing preparation cannot mutate
the caller. Gravity remains the scene's current authored -9.81m/s2 convention.
This helper is for the local glass scene, not planetary gravity or a fluid solver.

## Committed Quaternion Provenance

Normalizing an already committed f32 quaternion can move a component by one ULP.
The first version reproduced this at frame82 in repeated mixed-axis control;
the strong pour profile reproduced a strict authored-start mismatch at frame299.
The independent reviewer caught the control defect before acceptance.

Motion packing now optionally receives `committedPreviousQuaternion`. It must
be a finite four-component Float32Array within1e-5 of unit length, whose normalized
direction and sign match the historical pose within1e-12. The packet preserves
those raw words; contact math may normalize its private working copy. Moving
pause packets still fail. Valid pause endpoints preserve the same raw words.
Default callers without authenticated GPU feedback retain existing behavior.
The helper and sequence generator feed f32 authored endpoints into the next
speculative step, matching queue publication rather than integrating ideal f64
poses between submissions. No validator tolerances were widened.

Six control tests include120frames of repeated feedback, late failure, invalid
fixedStep, output isolation, malformed/antipodal raw inputs and moving pause.
Actual483particle mixed-axis three-step GPU chain passes exact publication and
clock checks. These are three predecessor-linked publications, NOT proof of
one atomic three-step root transaction; existing root-frame tests remain separate.
Actual240step tilt and240step lift both pass strict pose/clock/clearance checks.
No convergence, conservation or complete liquid-quality acceptance follows.

## Pouring Stress Reproduction

Cursor authored a mutually exclusive `--pour` profile: settle60steps, rotate Z
at1.2rad/s and lift Y at0.15m/s for240steps, hold180steps. At1/120s this authors
2.4rad and30cm lift over four seconds, not the old tiny0.2rad tilt. Eight tests
cover intents, old endpoints, path bounds, predecessor feedback and hold.

The exact-provenance actual GPU run rejects frame208 with status[1,18288,1105,0]
and all density flags zero. The208healthy-prefix snapshots pass strict sequence
checks; rejected particles, velocities, vessel pose and clock all roll back
bit-exactly. No later authored pose was committed. This is an OPEN collision
failure, not accepted pouring. Inspect the first failing contact phase next;
do not increase tolerances, skip particles or restart until a run happens to pass.
Extracting frame208 with the actual prior GPU particles/velocities/vessel into
`.air-agents/glass-pour-contact-208.json` reproduces identical rejection standalone.
The CPU f64 stepLiquid reference accepts that input (19038collision work,
496991neighbor visits). This narrows investigation to GPU phase/numerical
behavior, but does not identify the precise failing stage or prove f64 output
matches the GPU's intermediate density trajectory.
The pre-fix normalized run reached480 but failed authored-start verification, so
it is NOT a valid success baseline. It also exposed the missing world-floor
liquid collision; the rendered checker floor is not currently a solver collider.
Spill multi-grid growth/world-floor coupling and browser interaction remain open.

```text
node native/tools/glass-fluid-sequence.mjs create .air-agents/glass-pour-exact-480.json 480 --pour
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/glass-pour-exact-480.json .air-agents/glass-pour-exact-480-results.json
node native/tools/glass-control-fixture.mjs .air-agents/glass-control-shared-exact.json
native/target/debug/liquid-fluid-probe.exe shaders/compute/liquid-glass-contact.wgsl shaders/compute/liquid-motion.wgsl shaders/compute/liquid-density.wgsl shaders/compute/liquid-frame.wgsl .air-agents/glass-control-shared-exact.json .air-agents/glass-control-shared-exact-results.json
node native/tools/glass-control-fixture.mjs .air-agents/glass-control-shared-exact.json .air-agents/glass-control-shared-exact-results.json
node --test tests/glass-control-frame.test.mjs tests/glass-fluid-profiles.test.mjs
```

The pour command is expected to exit nonzero and preserve its prefix until the
collision failure is fixed. TLS browser verification is awaiting explicit user
approval to trust this host-only development certificate; do not bypass TLS.

Cursor glass-pour-sequence-20261003-v1-ce2151a5 completed exit0/165.32s, two
allowed paths, no scope violations. Codex Poincare found the quaternion issue;
main fixed it and the post-fix review found no remaining provenance defect.
Additional malformed/antipodal/moving-pause tests cover its remaining test gaps.
