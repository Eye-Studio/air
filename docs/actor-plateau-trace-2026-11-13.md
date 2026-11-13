# Actor plateau trace bound: OFF prototype

## Actual motivation

Ordinary local Rocket ready-profile retains52.33ms GPU and24.31ms atmosphere:
rocket-ordinary-profile-2026-11-13.md. Source inspection finds a distinct bound
admission gap in globalReliefTraceSample: actor-local directional stepping is
allowed when the camera support is distant, but overlapping broad supports
generally retain the combined global bound. Deep inside the actor plateau the
camera correction is multiplied by a zero actor mask. This is a candidate
opportunity, not measured attribution or proof of how often it is used.

## Method and invariants

`shaders/webgpu/actor-plateau-trace.mjs` adds one guarded branch inside the v4
case only. It requires the ENTIRE existing local3x3-cell rectangle strictly
inside the actor weight-one plateau, with additional0.125cell margins, valid
dimensions, blend width and integer1..64moat. Coordinates at the current point
must also retain the existing local trace margin. Malformed/nonfinite values
fail closed. The unchanged original trace function remains the fallback.
The caller also requires BOTH existing actor/camera trace distances<=1. This
preserves original broad-domain selection: angular plateau membership alone
does not imply broad support, and outside support the original trace can return
a parent-only field. Existing nonoverlap actor-local paths are left alone.

The candidate calculates the original combined-bound safe distance, calls the
existing globalReliefPointLocalTrace and accepts ONLY its finite positive,
strictly improved directional result (local.z==1), with finite reach>1metre.
It returns the ORIGINAL globalReliefField value with the tighter rate and
existing bounded reach. The marcher still clamps overrelaxed steps to that
reach. Height values, composition graph, local triangles, root tests, step cap,
Sun quadrature, visibility masking, lighting and GPU resources are unchanged.

This is NOT the rejected point-pair parent-elision field graph. No parent/camera
sampling is omitted from the field; only trace bound selection changes. Source
pins protect15functions, including projection, frame loads, mask, field and
bound-defining dependencies. Namespace/range/drift/reapplication guards reject
unsupported source; no production registration, option or default is added.

## Evidence and limits

Three focused source tests PASS, including exact restoration after removing
only the added helper/branch. Actual Naga validates generic and specialized
point-pair atmosphere modules. Field, local-trace helper, marcher and normals
remain byte-identical. Initial duplicate-declaration test failed because the
selector threw before the builder's own range diagnostic; declaration count is
now checked first, and the original negative test remains unchanged.

Independent Codex review identified missing moat validation and incomplete
bound-dependency pins; both were corrected before qualification. The review
also identifies the remaining numerical obligation: real-arithmetic plateau
identity is not a portable bound on all rounded full-mix evaluations. Existing
projection/reach/directional margins are inherited, not newly certified.

NO GPU pipeline execution, root agreement, full image agreement, speedup or
release acceptance exists yet. Next: real GPU branch/domain controls and actual
admission counts using retained scene inputs, followed by original image/cost
gates if useful. Preserve the prototype OFF on any failure; do not replace the
global field, expand the step cap or claim unknown intervals are clear.
Browser Rocket remains active; arrange an uncontended GPU slot before execution.

Branch-control preparation is now implemented and independently tested:
actor-plateau-controls-protocol-2026-11-13.md. Current caller also checks both
existing broad distances<=1 before the plateau test, preserving original field
selection. Hardware-computed rates are recorded rather than reconstructed with
host-double arithmetic. Eight tests and Naga pass, CPU preparation archived;
no actual GPU execution, performance or release admission follows yet.
