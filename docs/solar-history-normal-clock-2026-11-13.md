# Source-Bound History With Advancing Clock

## Implemented Contracts

RHI creation now accepts explicit `dryWaterSource:true`, requiring
`primaryWater:false`. It forwards that source option to primary/atmosphere and
continuation graph assembly. Nonempty or malformed scene water lists reject
before upload, including a scene packet supplied at frame admission. This
authenticates the absent-water uploader contract; default remains unchanged.

`createAtmosphereSolarHistoryPass({projectUniforms:true,...})` requires dry
source and captured primary/canonical-atmosphere source from the same renderer
bank. It derives the conservative read projection from `traceMain` and the
pre-history `atmosphereMain`; it does not accept caller-provided lane lists.
The prepared owner's `packFingerprint` checks bank lifetime and copies only
those source-derived lanes, together with the caller's complete scene identity.
The renderer checks owner branding and packs AFTER the final uniform rewrite.

Camera, coverage/ray-Y, Sun, density and other reachable inputs remain in the
key. Only absent dependencies may be omitted. Geometry/refit/primary-raster
depth/resource generations remain caller-owned, not inferred from uniform data.
Source changes must prepare a new owner; unsupported projection syntax rejects.

Independent review found that a source string could exist before trace pipeline
preparation succeeded. A post-run CPU-tested guard now additionally requires
`bank.pipelines.trace`. The recorded GPU run had a ready core; this extra rejection
guard does not change its shader or packing. Evidence replay explicitly permits
only that documented one-condition source difference, not arbitrary edits.

## Actual GPU Result

One retained RHI/device, authored stationary Rocket/real v4 camera-resident
terrain, 512x320 internal target. Six ABBAAB cohorts, twelve warm frames and
twenty-four measured frames each. Unlike the previous experiment, no clock/tick
freezing hook was used: frame time advanced by 1/60 and the RHI-owned sample
counter advanced normally. CPU packed snapshots confirm both advance in all
144 measured frames. They are staging evidence, not GPU uniform readbacks.

| Role | Median ms | P95 ms |
| --- | ---: | ---: |
| Canonical dry | 12.779520 | 13.762560 |
| History | 10.158080 | 11.075584 |
| History | 10.092544 | 11.403264 |
| Canonical dry | 12.845056 | 13.828096 |
| Canonical dry | 12.779520 | 14.680064 |
| History | 9.895936 | 11.468800 |

Median-of-cohort medians differs by 2.686976 ms (21.03% lower GPU time) within
this stationary workload. All 72 measured history tickets show completed reuse.
All six final stored HDR images are byte-identical. Four camera-position/reset
controls also match canonical HDR exactly, using canonical warmup rather than
claiming moving reuse. No GPU or fallback errors were recorded.
The dry canonical HDR also matches the earlier water-capable canonical baseline
byte-for-byte for the identical archived terrain/scene fixture.

Core preparation reached its next stage around 145 seconds; the entire process
took 343.42 seconds. This does NOT demonstrate faster NVIDIA compilation.
The contract receipt's legacy phrase "frozen QA" refers to stationary geometry;
`normalClock:true`, null frozen-tick flag and actual changing words establish
that sampling/time were not frozen. Future tool messages clarify that wording.

## Evidence

`docs/evidence/solar-history-normal-clock-20261113/gpu.zip` retains raw HDR,
per-frame tickets/uniforms, timings, source provenance and scoped source snapshots.
Its identical terrain field references the earlier rejected archive by SHA-256.
`tests/solar-history-normal-clock-evidence.test.mjs` independently checks monotonic
time/ticks, retained-lane stability, exact images, reset behavior and timing
quantiles. Older frozen bridge receipts retain explicit historical source pins;
they are not reused as qualification for this new key.

## Open Acceptance

Both options remain OFF by default; no browser game scene enables them yet.
This is not the reported ordinary 788x559 view, browser streaming/RAF, Sun motion,
dynamic-geometry identity, continuous camera motion, native parity or a startup
fix. Do not deploy this as a claimed general 21% FPS improvement. Next is the
actual problematic view/resolution and a production scene/depth identity owner.
