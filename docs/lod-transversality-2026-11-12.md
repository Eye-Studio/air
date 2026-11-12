# Conditional LOD Root Displacement Bound

Shared geometry policy primitive: engine/terrain/lod-transversality.mjs.
Not imported into normal rendering; runtimeAdmitted:false in every result.
This is preparation for the unresolved L1 grazing image gate in
terrain-lod-recovery-2026-11-12.md, NOT a completed LOD fix or FPS improvement.

Given WHOLE-bracket bounds for the composed canonical field, fixed-sign radial
speed magnitude A, tangent speed upper bound B and terrain slope upper bound L,
the canonical field derivative magnitude is bounded below by A-LB when positive.
If complete field/residual/numeric error is E, displacement is bounded by
E/(A-LB), conditional on both compared roots lying in that bracket.
Product rounds outward upward, subtraction downward and division upward with
explicit F64 successors, including subnormal/overflow refusal. Zero residual
keeps zero displacement. Invalid/sign-unknown/grazing/over-budget inputs return
explicit fallback. Fallback means unproven, not mathematically unsafe.

Radial/tangent speeds are metres per ray-parameter unit, L is metres/metre;
the result/budget use ray-parameter units. Positive and negative radial signs
are explicit. A packet field Lipschitz value is NOT automatically L. Bounds
at one hit point or centre ray cannot be substituted for whole-bracket bounds.
The source error must include all parent/fine/actor/camera blend and numerical
effects, not only raw decimation differences.

Verification:3tests PASS: outward normal-incidence estimate, invalid/zero-sign/
overflow/subnormal/grazing/budget refusal, deterministic inward AND outward
analytic plane families. Independent review prompted explicit magnitude/sign
names, units and the conditional/non-necessary distinction. No GPU or branch
image test repeated; no current-source bounds constructed by this function.

Open before use: canonical source-owned whole-bracket bounds, root existence
and earliest-hit/prefix coverage, canonical-normal variation/normal-image gate,
whole-frustum/pixel-domain selection, GPU rounded implementation, atomic frame
publication and producer-inclusive performance. Detailed/L0 must remain where
any prerequisite is unavailable. Sun/secondary/physics domains are not admitted.
