# Angle Reserve Experiments

All options remain OFF and QA-only. Reference: [WGSL accuracy table](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy).
asin permits the worse of absolute6.81e-5 and inherited atan2/root accuracy;
atan2 requires normal finite y and supported normal x, allowance4096ULP.

## Reviewed Atan Candidate

For normal exact angle theta, delta=4096*2^-23=2^-11 bounds relative
error. Expressing source plus computed endpoint error against computed c
requires2delta/(1-delta)=2/2047<.001. Candidate retains original normal/fixed
sign guards, interval upper-endpoint reserve evaluation and128minNormal FTZ
floor. That floor is essential for subnormal angles. Codex worker Popper
conditionally accepted this argument, not the whole coordinate model.

Atan-only actual RTX3060Ti PID24416 terminal0/23.893s:273rays,22884queries,
178clear/95UNKNOWN,22batches,summed GPU133.235ms. Baseline34944queries/allUNKNOWN/
135.791ms. Not controlled warm-clock A/B and still unsuitable for runtime.
Archive evidence/relief-atan-only-20261112.zip includes raw records and WGSL.

## Unqualified Asin Experiment

Replacing inherited-width expansion with absolute floor alone was tested, but
review identified a proof gap: containing exact asin and inherited outcomes
does not alone prove the symmetric inherited error allowance. For example,
I=[theta,theta+e] does not cover theta-e. Do NOT promote asinUnion or describe
its all-clear results as certified visibility. Unit tests only exercise the
conditional set union and arithmetic coefficient, not this missing premise.

Actual asin-only PID7812 terminal0/22.701s:34944queries/273UNKNOWN/153.682ms.
Actual asin+atan PID12560 terminal0/25.278s:12077queries/273clear/85.852ms,
but clear status UNQUALIFIED due to asin proof gap. Every available fixed
reference sample remained enclosed; finite sampling does not fill the gap.
Archives evidence/relief-asin-union-20261112.zip and
evidence/relief-angle-reserve-20261112.zip retain both measurements.

Next derive a uniform symmetric inherited asin error using source-domain
operation bounds, or use the unchanged safe width expansion. Do not remove
guards/reserves to obtain green counts. Even qualified clear coverage needs
lower workload cost and actual full-RHI/image/performance acceptance.
Eight focused tests pass; production/default source stays unchanged.

## Safe Partition Follow-up

`parent-asin-partition.mjs` divides the input at arbitrary finite monotone F32
pivots, preserving original endpoints and sharing every internal boundary.
Each closed subinterval uses UNCHANGED inherited-width/symmetric reserve.
Hull covers the original interval, irrespective of spacing/repeated pivots;
invalid partitions fall back to the unchanged whole-interval bound. No new
asin accuracy assumption. Independent Popper review confirmed this argument.
Unlike ideal arithmetic subdivision, arbitrary pivot coverage does not require
each pivot to enclose an ideal k/8 boundary.

Actual RTX3060Ti PID25072 terminal0/34.937s, atanReserve+asinPartition (not
asinUnion):15465queries,245clear/28UNKNOWN,18batches,121.176ms summed GPU.
Parent API preparation10.517s. Five fixed batches enclose9575 reference samples
each; no errors/11resources released. Archive
evidence/relief-asin-partition-20261112.zip retains raw shader/input/work/timing.
Nine focused tests pass; tests/sample agreement do not certify full transport.
Still OFF and unsuitable for real-time use at this cost. Next examine remaining
28rays and recurring batch costs; no unchanged rerun or budget increase.

## Residual Frontier Audit And Next Candidate

Read-only Popper audit: all28UNKNOWN rays exhausted128queries;1790final leaves
were never evaluated. Their909distinct saved parents are valid policy2,
state[4,31,3,0], zero-straddling. Do not call those children GPU stage failures.
759parents retain the same parent-height range339.107..346.578m, including
ray159/batch17,row1 over6616.708..6618.803m (only2.10m wide in time).
All909have zero camera height/weight. Persistent parent span dominates residual.
Per-pass summed GPU: radial16.777/actor40.108/parent37.880/camera16.712/
compose9.699ms. Timestamp sums alone do not establish instruction causality.

New source-only prototype `parent-explicit-latitude.mjs` deliberately changes
the nonpolar normal source graph to atan2(y,sqrt(1-y*y)), with original asin
fallback elsewhere. Its bound targets explicit inherited graph, not asin's
worse-of symmetric contract. Two CPU/source tests pass, but NO generated GPU
pipeline, new scalar/reference comparison, image or cost validation yet.
Next qualify actual scalar results of NEW graph before using narrower bounds;
do not reinterpret old asin captures as execution of this source.
