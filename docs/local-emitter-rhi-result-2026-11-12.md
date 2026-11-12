# Local Emitter Full RHI Result

Full original goal remains ACTIVE. This result does NOT qualify ordinary
activation, browser FPS, native/mobile, or fast startup. QA flag stays OFF.

## Protocol And Correction

Actual root727a747a5 RHI, stationary Rocket rigid mesh/atlas, dual-point Earth
relief and real day/night assets, render512x320/display1024x640. One RHI/device/
resource set. The QA factory proxy installs BEFORE renderer capture; canonical
role requests retained shader capabilities only, never modifies uploaded lights,
math, bindings, cache or dispatch. Candidate role uses actual emitter demand.
Initial candidate prepares absent sources before any canonical capability request.

First child18656/session95000 exited1/136944.4801ms: the old runner asserted
reflection base ready BEFORE real-frame publication. Compiled OFF leaves were
ready, base was correctly idle. No image/cost acceptance follows from that run.
Corrected protocol checks compilation first, then requires ready base after the
actual first frame. First-submit/GPU-completion timestamps precede image copies;
copies of actual496B scene-uniform queue writes are retained. This fixes setup,
not a renderer change or an unchanged attempt to obtain favourable timings.

Corrected child22304/session11340 exited0/467316.9967ms, without deadline,
GPU errors or fallback-texture warnings. Both sessions are terminal; no GPU job
remains live. Existing Chrome tabs and rootdist/server were not touched.

## Quality And Cost

ABBAAB,6cohorts/state,40draws each:12warm+28steady GPU frames,28CPU/counter rows.
Two states: no local emitters, and headlamp25 plus2analytic line lamps. All12
cohort-LAST display/HDR images match byte-exactly. HDR finite; full uniform bytes
match except stochastic tick, whose modulo4phase matches. Lights change the HDR
image, a COMBINED witness, not independent headlamp/line acceptance. Every timed
frame uses the declared effective pipeline policy. No recurring measured GPU
buffer/texture allocation or external-image upload. Not every frame is captured.

| State | Canonical Median/P95 ms | Candidate Median/P95 ms |
| --- | --- | --- |
| OFF |10.878976/15.925248|10.813440/14.876672|
| Both ON |14.811136/19.267584|14.548992/19.922944|

Steady and inclusive median/P95 gates pass, but Both-ON warm-maximum ratio
1.139610 exceeds predeclared1.05. Overall COST QUALIFICATION FAILS. Do not relax
the gate or infer causality from one peak; shader capabilities in both timed
ON roles are the same. No unchanged rerun or deployment follows this result.
The failing candidate warm peak is cohort5/frame3,23.003136ms: pro-trace9.306112,
Direct10.092544,Specular1.114112 and atmosphere1.835008ms. Trace is unchanged by
emitter specialization; aggregate Direct includes unchanged substages too.
This localizes recorded time, not its cause or an external-contention proof.

## Startup Attribution

First submit94621.8057ms, GPU-complete94793.8279ms after RHI creation begins.
This is STILL SLOW. It is offscreen, not browser display latency; previous failed
preparation/cache history and no matched cold baseline prevent a startup ratio.
Two initial affected lighting modules reconstruct as absence variants from the
retained canonical sources. Expensive local lighting is not silently compiled
before the first frame, but it was not the only remaining slow work.

Longest pipeline API intervals before first frame, identified by exact generated
WGSL hashes (API wall includes driver/promise scheduling, not isolated CPU):
- specular-solar-lighting.wgsl:42169.9132ms, f3b7f6fa62363dc3c92e6a19c24240e2654ca1fa355d30ecbe99f7ef9039b2d3.
- direct-prepare.wgsl:16878.2281ms,93eaacb6de844f9f3eadb81987e63505ceb90541913eb3925ecc3bf34e915ab9.
- atmosphereMain:8255.3846ms,cf9eb242f8886b2c08705fc6dae2f75c5e42f1eb1e04c9fac6616f49058c0324.
- direct-solar-visibility.wgsl:7717.6502ms,9c375d6c264fbfd6faeb5e01b59fbe0782eee0cae3ea86d810b504ae5e7c15a0.
- specular-expand.wgsl:6147.4090ms,42b4fb6b5de3d1e550cb3d0d36f982f05b914e79a0123c8c8f0332367b7aa7ec.

Next inspect the remaining actual solar/prepare closures and the warm peak's
pass timings; do not repeat isolated headlamp/stellar probes or this unchanged
full-RHI schedule. Root shader graph differs from current public selected main:
this is same-root integration evidence, not production/native parity.

## Evidence

Archive14589325B SHA256
`29c6a59f0f9a5dc51b182a1d20e004574461bf7b2f65f274fa8250d7484232fd`:
`docs/evidence/local-emitter-demand-rhi-20261112`. Retains failed setup,
corrected raw images/HDR/UBOs, timings, shader corpus/API timeline and verified
renderer-source bytes. Reader `tools/local-emitter-rhi-evidence.mjs` reconstructs
source policy and contracts, and returns cost rejection rather than throwing
away correct image evidence. `tools/pack-local-emitter-rhi.mjs` verifies replay
before packing. GPU success and deployment eligibility remain separate.
