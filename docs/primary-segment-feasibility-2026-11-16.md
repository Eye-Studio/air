# Primary Camera Segment Feasibility

Result: do NOT connect the current whole-ray interval schedule to primary
fallback. It would add work without useful clearance on this finite cohort.
No production source, root caps, tolerance, quality, renderer or FPS change.

## Why This Workload

Canonical Sun feasibility already found0clear/273UNKNOWN; see
canonical-relief-rays-2026-11-12.md. That is not primary-camera evidence.
New selection comes from the actual primary exhaustion map in
seeded-root-work-2026-11-15.md:1,989 unresolved negative pixels across rows58..64.
For each row select the first, middle and last exhausted column, deduplicated.
This yields19 rays, not a random sweep or complete1,989-ray qualification.

`tools/primary-relief-segment-feasibility.mjs` authenticates that map and the
original frustum terrain/UBO archives. GPU executes unchanged proCameraRay,
proScreenUv and stable shell functions, with original0.01..1e12 caller clipping.
It records actual F32 origins/directions/shell endpoints, not CPU approximate
camera reconstruction. No terrain root/field is executed in this capture.

Owned D3D12 child29632 exited0/1256.527ms; errors/diagnostics0. This elapsed is
whole-process wall time, NOT a scene GPU, CPU-envelope or compiler measurement.

## CPU Model And Outcome

Actual captured rays enter existing buildComposedReliefEnvelope with affine
vertical, signed height polynomial, support crossings and tight smoothstep.
Point/parent angles remain original canonical, no finite quotient substitution.
This is a declared CPU operation model, not a GPU whole-field certificate.
The existing classifier has8queries/ray, maxDepth32/minSpan.25m, left-first,
stopAtFirstUnresolved. No caps, spatial stencils or source data changed.

152 total queries ->0clear/0blocked/19UNKNOWN/0unsupported segments. Every
envelope attempt reports the same parent-coordinate admission failure:
positive normal Z and fixed normal X/Y signs are required. After eight splits,
the first unresolved span still starts at.01m and ends roughly1.16..1.55km;
no positive prefix was established. This is a MODEL DOMAIN FAILURE, not proof
that the world is blocked, empty, discontinuous or that GPU atan2 is wrong.

Do not raise budgets, clear misses, replace canonical angles or activate a queue
based on this result. Full-ray classification from a very broad shell interval
is not currently a useful cheap primary prepass. Next investigate a bounded
positive PREFIX/domain partition matching the consumer, or a different proven
spatial acceleration. Any unknown remainder must retain canonical fallback.

## Evidence

Archive `docs/evidence/primary-segment-feasibility-20261116.zip`,15375bytes,
SHA256 `e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076`.
Includes actual camera/shell inputs, output, executed source, process owner,
CPU report/tool and manifest. Original field/UBO/primary shader are authenticated
through the existing archive loader, not duplicated. Tests regenerate selected
pixels/input/shader, replay every CPU classification, validate Naga and reject
changed ray metadata, nonunit direction, truncation and fabricated clearance.
Neither positive primary hits nor all uncovered primary pixels were analyzed;
do not extrapolate sample counts to full-frame cost or claim full consumer work.
