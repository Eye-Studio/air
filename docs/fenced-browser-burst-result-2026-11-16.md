# Completed fenced browser GPU burst

The existing combined Earth QA run reached core/atmosphere/base reflections
ready before the manual button was clicked once. The burst completed240bounded
submitted frames and returned to ordinary scheduling. Console had no observed
render errors before admission; no other tabs or settings were changed.

The visible completion report retained the rolling LAST120statistics, not all
240raw frame times. Derived visible-report receipt:
`evidence/fenced-browser-burst-20261116.json`. The target was788x559, display
1577x1119, pixelScale2, full precision relief, fixed daylight/camera, mono,
actual character, house/spheres, imagery and requested base reflections ready.
This QA cohort is not ordinary Rocket, moving gameplay or native acceptance.

| Boundary | Median ms | P95 ms |
| --- | ---: | ---: |
| Full GPU |39.321600|39.452672|
| Specular |16.515072|16.646144|
| Atmosphere |8.323072|8.323072|
| Primary |6.160384|6.160384|
| Direct |4.194304|4.259840|
| Glass |2.621440|2.621440|
| CPU total |23.900000|44.610000|
| CPU character subset |9.800000|26.145000|
| CPU shadow BVH subset |7.050000|15.320000|

CPU subsets overlap; do not add all rows as independent work. GPU timestamp
quantization means equal rounded percentiles do not prove zero variance.
Specular accounts for over40%of the total median, with atmosphere next; further
terrain-prefix microbenchmarks alone cannot establish an end-to-end FPS fix.

The scene interval median71.6ms is fenced diagnostic scheduling, not display
FPS. Its prior ~1s idle interval and low-frequency GPU state no longer dominate
the report, but per-frame clocks were not retained. No paired reference, raw
per-frame timestamps, image/HDR comparison or performance improvement is
claimed. The goal's100FPS ambition is plainly not achieved by this result.

Two receipt tests validate the preserved cohort/finite statistics/limits and
bottleneck ordering; they do not independently recompute quantiles without raw
samples. Do not rerun the unchanged burst just for a more favorable number.
