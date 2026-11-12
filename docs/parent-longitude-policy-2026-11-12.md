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

## Operation Envelope

`engine/world/parent-finite-longitude-envelope.mjs` bounds this explicit policy's
rounded quotient, normal atan fallback and mixed guard domains using existing
F32/FTZ operation models. Intervals straddling x=.5 fail closed; admitted threshold
scaling uses exact power-of-two scaling. The mixed case unions clipped quotient
and sign-separated normal atan tails, not raw atan2 at zero.

`boundParentRayCoordinates({finiteLongitude:true})` opts into this source model
and no longer requires fixed X sign before that helper. Default false retains
the old fixed-X refusal; fixed Y/Z, latitude, wrap and primitive limits remain.
18 focused tests pass, including normal/zero/mixed-threshold controls, malformed
policy and unchanged canonical refusal. One initial test constructed a negative
range in reversed order; corrected test ordering before rerunning all checks.

This is an output enclosure for a named changed-source operation graph. It is
NOT yet a full-field source-to-real-reference error envelope, and does not
qualify GPU execution. No shader/runtime activation, compilation or deployment.

## Full-Mixing Front Gate

The composed operation model accepts explicit/defaultfalse finiteParentLongitude,
forwarded only to parent coordinates. The diagnostic evaluates the SAME275
canonical first-unresolved domains from authenticated source/ray archives. It
uses full mixing (opaqueActorElision=false), affine altitude enclosure, bounded
height polynomial, support-crossing unions and finite point angles. Every policy
is recorded explicitly.

Without the new parent policy:273UNKNOWN,1negative,1zeroIncluded. With it:
273positive,1negative,1zeroIncluded,0UNKNOWN. This is a full-field changed-source
operation bound, not yet a paired source/reference error bound or full-ray cover.
No canonical shader equivalence or GPU execution is claimed.

An existing GPU evidence test initially failed a current-source byte-equality
check because the parent module gained opt-in behavior and diagnostics. Historical
capture bytes were NOT replaced or repinned: parent SHA remains
8a3371d3db63dbe4bf5f00fc2516347cf898aabf9a0c2b1b76bfa96d204ff2ea.
The test now separately authenticates that historical source and replays every
captured context through it and the current DEFAULT implementation. Numerical
outputs match exactly; only additive failedAxes/directionBounds diagnostics are
excluded from semantic comparison. All unchanged dependencies keep byte-equality
checks, and the original GPU sample/source/negative-control verifier is unchanged.
Eight integration/evidence tests pass. Next is a tiny changed-source scalar GPU
probe/error qualification, not the rejected interval monolith or activation.

## Whole Clipped-Domain Operation Cover

The changed full-mixing source operation model now runs the existing ordered
classifier on every retained input domain, with maxQueries128/minSpan.25/
maxDepth32 and no opaque actor elision. Results:274clear,1negativewitness,
1zero/contact; all273original retained source rays clear. Traversal uses13363
queries, at most53perray. Every clear partition spans its exact input endpoints,
has adjacent strictly positive leaves, and each of6804positive leaves is queried
again to require identical bounds. These6804verification queries are counted
separately and not included in traversal cost.

All273source intervals were CLIPPED in the retained corpus relative to their
original requested maximum distance. This gate does not prove that clipping
operation, original unbounded Sun requests, universal compiler behavior or actual
GPU traversal. Non-clear partitions include explicit UNKNOWN/unvisited pieces;
their complete partition is not evaluated coverage or earliest-root proof.
Six focused integration/evidence tests pass; independent review found no clear
coverage gap and required these scope distinctions. No GPU rerun or runtime/
deployment change. Next is actual consumer image/paired-cost qualification,
not repeating the scalar probe or adding another generic interval helper.
