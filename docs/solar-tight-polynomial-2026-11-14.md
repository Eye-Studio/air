# Tight polynomial weights unblock a changed-angle field candidate

WGSL2026-11-06 accuracy table restricts atan2's4096ULP guarantee to finite normal
y and supported normal x. Crossing zero/subnormal arguments cannot simply be
accepted by widening the existing canonical proof. Official source:
https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy

Existing finite-point-angle/parent-quotient source policies were measured as
CHANGED-source candidates, not as bounds on unchanged canonical atan2.
With support-crossing unions and polynomial height composition they still
gave0/175admissions: raw interval evaluation of repeated smoothstep t lost
correlation and exceeded the height polynomial's permitted weight domain.
32uniform segment subdivisions also0/175, costing125msCPU in that observation;
do not repeat unchanged or port this rejected subdivision scheme to GPU.

New smoothstep-polynomial-envelope.mjs intersects that raw enclosure with the
monotone real polynomial's endpoint range plus gamma16*5 and FTZ/F64 reserves.
It does NOT clamp output to[0,1]; possible rounding overshoot remains. Applies
only to the declared t*t*(3-2*t) graph and accurate fusion/reassociation model,
with already-enclosed clamped input t. Independent Popper review found no
concrete underbound in this model; this is not arbitrary builtin/compiler proof.
Opt-in tightSmoothstep affects CPU point-value/mask/composed envelopes only.
Default outputs and shader/runtime settings remain unchanged.

Changed-angle+tight-polynomial candidate:175bounded/0unknown,125positive
whole-segment field lower bounds. Every25positive-hit baseline GPU control
remains nonpositive, and no positive admission overlaps a baseline hit.
Preparation72.4ms/175queries28.9ms singleCPU observation, NOT runtime GPU gain.
Evidence: evidence/solar-finite-angle-tight-20261114/cpu.zip. Replay preserves
both0admission failures,32subdivision rejection and125candidate classifications.
100001full-range and9000narrow rounded-polynomial samples are enclosed.

Candidate GPU field values/image equivalence have not been tested; observed
baseline shell endpoints are not an outward candidate-segment certificate.
No production source/setting/default change or FPS acceptance follows. Next
execute the existing changed-angle source against the same rays and compare
field values/roots before any full-RHI performance integration.
