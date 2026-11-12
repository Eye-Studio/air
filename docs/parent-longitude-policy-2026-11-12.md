# Parent Longitude Policy Candidate

OFF source transformation: `shaders/webgpu/parent-zero-longitude-source.mjs`.
Requires the pinned point-pair v3/v4 parent1 source and exact original
`globalReliefLatLon` body. The selector masks comments, rejects duplicate bodies,
helper collisions, repeated transformation and inconsistent source ranges.

Only parent longitude changes to an explicit guarded quotient: for x>=.5 and
abs(y)<=x*2^-12, return y/x; otherwise keep atan2(y,x). Parent latitude, field
mixing, resources and traversal are unchanged. The transformation composes with
the existing qualified-but-OFF point finite-angle policy. It is a changed source
graph, NOT a broader guarantee for canonical atan2.

For real q=y/x in this branch, abs(q-atan(q))<=abs(q)^3/3<=2^-36/3.
This is not a GPU error bound: rounded predicates, FTZ, division, coordinate
scaling, bilinear interpolation, weighted support and composition remain to be
propagated. WGSL's listed atan2 f32 accuracy domain requires finite normal y:
[WGSL floating-point accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).

Three tests pass: exact source delta/composition, guard/fallback controls including
signed zero/subnormal input, and malformed/collision/range refusals. These tests
do not compile WGSL or run GPU pipelines. No runtime registration, build, GPU
job, deployment or speed claim. Next gate is CPU source-to-reference field-error
propagation on the already retained ordered leaves, before a tiny scalar GPU probe.
Do not repeat the rejected whole-field interval monolith.

Passive browser check this turn found the existing Chrome window on local4173
GROUND scene selection, not an executing scene. Remote-debug ports9222/9223/9333
were absent. Accessibility was read without input, navigation or activation.
No ordinary scene FPS or image acceptance was obtained. Localdist was unchanged.
