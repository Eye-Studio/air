# Exact terrain cache: first full-RHI comparison

Positive isolated result with instrumentation limits, NOT ordinary/native
activation or closure of the reported3FPS. Owner24936 exited0 in301348.410ms
under480s, empty GPU/cleanup errors. Real Rocket assets, objects, lighting,
reflections, atmosphere and post remained at512x320 /1024x640.

## Cold Fill And Raw Timing

All163840 queries completed before publication. Pending after seed and3 explicit
chunks:1989 ->473 ->2 ->0, invalid/overflow0. Cap4 was not increased.
Fill105.421ms EXCLUDES preparation/pipeline/private-upload setup, not total cold
startup. Owner5702512B plus QA private field12886552B =18589064B owned data,
excluding original renderer targets/assets. The5.44MiB owner is not total cost.

ABBAAB,8 warm/16 measured per cohort, GPU median/P95 milliseconds:

| Cohort | Mode | Median | P95 |
| --- | --- | --- | --- |
|0|extended reference|22.151168|22.282240|
|1|warm cache|8.454144|8.454144|
|2|warm cache|8.454144|8.519680|
|3|extended reference|19.398656|22.347776|
|4|extended reference|19.398656|19.529728|
|5|warm cache|8.454144|8.454144|

Pooled48-sample medians19.464192 ->8.454144ms (about2.30x against THIS extended
32768-step reference, not production's truncated1024 pass or a first-zero
oracle). Retain reference drift/host fence outliers; clocks uncontrolled.
Both measured roles:0 buffer/texture allocation,0 texture uploads,7 buffer
writes/6656B per frame. Private field uploaded once; no warm root-array transfer.

## Image And Lifetime Evidence

All6 RGBA8 images exactly match:
`f45c150aec146dc330fc314f63f4b005876ffe32b7d921ffeb612e65bb520a46`.
Changed-Sun reference/warm also match, with a DIFFERENT hash:
`535d7f6428e19eccd49bfaf6a0d75f84774f67bdf6735b11abedb6204cafc7d5`.
No raw primary-depth/normal comparison. Camera/phase/source-generation refusal
is CPU-only, not moving-view/streaming GPU refill proof. All74 leases released,
73 warm frames completed; fenced disposal destroyed cache/private field.

## Instrumentation Review And Next Gates

First run assumed endFrame return marked submission, although later RHI host
callbacks can throw after queue.submit. Not triggered here, but unsafe on
failure. New observer tracks successful command-buffer submission through
timing proxies; tests cover failed submit and later host error. Submitted
frames now fence rather than discard.

First reference reused traceMain, poisoning the capture observer's second-source
invariant after its initial snapshot. Latent (snapshot not reused), not a GPU
error, but limits observer claims. Future reference has a distinct entry name.
Original/generated sources and prepare/fill/total cold times are now recorded.
These instrumentation corrections have NOT rerun the full GPU comparison.
Do not repeat unchanged cohorts seeking improved numbers.

Still open: inclusive cold cost, moving/refill behavior, actual source publish,
ordinary browser input/RAF/settings and native parity. Whole-renderer NVIDIA
startup still took minutes; that severe requirement remains unresolved.
