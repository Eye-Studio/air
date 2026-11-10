# Rocket Local Query Compilation Candidate

## State

This is progress toward smaller production shaders, NOT a released fix.
Public/LAN runtime remains `261b0b2b`; no deployment was repeated.
Candidate branch `codex/rocket-local-shadow-compile` is based on clean main
`77463a9be`, currently `a68268ff40275fbdd592bafa563ad0f74b43d07c`.
`localShadowQueries` stays false by default; the game does not activate it.
The full original goal, browser 3 FPS and native parity remain open.

## Implementation

The isolated candidate ports the shared ordinary dry Direct local-shadow
factory plus minimal RHI admission and dispatch wiring. It compiles nine unique
modules and retains the canonical emitter positions, intersection equations,
headlamp character-before-body order and sampled-line body-before-character
order. It does not weaken terrain precision or substitute proxy shadows.
Scratch is bounded to a tile: 240 bytes/pixel, not full-screen query storage.

The first fixed schedule dispatched 50 stages/tile with line capability even
when no lines existed. The next version coherently shortens both CPU schedule
and shader completion count to active emitters. A subsequent zero-radiance
case omits every query chain only when packed headlamp intensity is not above
the canonical f32 0.001 threshold AND line count is zero. Active lines still
retain emitter index zero. Mandatory prepare/local/solar/compose stages remain.

Per-view demand comes from the actual uploaded uniform words 90/35/14. The
tiled owner snapshots complete masks/depths before allocation/callbacks and
rejects invalid counts/depths or masking a mandatory occurrence. Stereo views
do not mutate a common CPU cursor. Target forwarding and output-only independence
have a direct regression test.

## Actual GPU Observations

These are sequential headless production-RHI cohorts at 512x320 with a 1024x640
final display, actual detailed v3 field, Rocket mesh/atlas and day/night maps.
All main measurements use 12 warmup plus 28 measured frames. They are not
ordinary browser FPS, cold-cache guarantees or Metal/native acceptance.

| Version | Reference GPU median | Candidate GPU median | Outcome |
| --- | --- | --- | --- |
| Fixed 50 stages (`87df50b98`) | 12.386304 ms | 19.988480 ms | Rejected performance |
| Active emitter count (`fdfbe0c4b`) | 12.386304 ms | 13.369344 ms | Not promoted |
| Zero-source and bounded depth (`825513665`) | 12.910592 ms | 13.041664 ms | Median near equal; P95 gate fails |

The last P95 is 14.811136 versus 13.172736 ms. A separate 28-frame idle cohort
is 6.291456 ms median / 6.815744 P95, but is not a paired idle comparison.
No buffer/texture allocation or image upload occurs in measured frames.

Actual DirectLighting pipeline operation falls from 41.869 s to 57 ms in the
last comparison; query body compiles in 1.365 s. Total owned runs are 148.040 s
reference and 108.224 s candidate. Other unchanged Specular operations remain
long. Do not call these controlled cold-cache speedups or claim every shader
now compiles in one second.

Full final-display bytes match for headlamp on, rigid omission and local light
off. They also match while scratch is reused across seven states:
8 hard lines -> no sources -> 4 hard -> 8 analytic -> headlamp-only analytic ->
4 soft -> 8 hard. The repeated eight-line image is stable; real line illumination
has an independent positive image witness. GPU errors/texture warnings are empty.
Actual field bytes and asset/input identities match between each compared pair.

## Review Correction And Expanded GPU Verification

Independent Curie review found a P1 after the last GPU capture: the depth bound
missed three-sample lines at mode 2 and fractional modes 2.5/2.75. It could leave
pending samples and produce black lighting. This bug never reached production.
`a68268ff4` fixes the CPU depth as the maximum of independent canonical demands:
headlamp 1/4/1 at `<0.5`/`<2.5`; lines 1/3/5 at `>1.5`/`>2.5`.
It passes boundary tests with headlamp on/off and 0/4/8 line counts. The GPU
seven-state capture belongs to the earlier `825513665`, NOT this correction.
The subsequent ten-state capture described below now qualifies the corrected
formula for these exact full-RHI inputs, not all scenes or browser gameplay.

Thirteen candidate source/host tests pass. Nine actual point-v3 modules passed
Naga before this CPU-only formula correction; Naga is not pipeline execution.
The probe includes three extra full-RHI cases at modes 2/2.5/2.75 with the
headlamp off. They now execute and match canonical final-display bytes.
Paired tail nonregression still fails; full selected tests/build and native
qualification remain pending. Do not enable or deploy this candidate.

## Same-Process Paired Results

`tools/rocket-rhi-frame-gpu.mjs` supports `AIR_ROCKET_PAIRED=1` with the headlamp
fixture. It recreates actual RHI owners on the same GPU device, with shared
immutable pipeline cache, in ABBAAB order. Each owner measures lit then idle,
12 warmup + 28 measured frames each. Setup/resource uploads are outside timed
frames. Each variant/state has 84 measured samples. A timing callback barrier
prevents late samples crossing cohort boundaries. No browser tabs are touched.

| Candidate | Lit Median / P95 Ratio | Idle Median / P95 Ratio | Gate |
| --- | --- | --- | --- |
| `a68268ff4` | 1.047368 / 1.091346 | 1.021276 / 1.029126 | Reject lit P95 |
| `4352b60ba` | 1.042105 / 0.963134 | 1.021276 / 1.105263 | Reject idle P95 |

Ratios are candidate/baseline. Every median and P95 must be <=1.05; neither
candidate passes the combined gate. Do not average away a failing state or
select the favourable cohort. These are short headless cohorts, not proof of
browser 3 FPS causation, cold-cache compile time or idle GPU isolation.

`4352b60ba` elides body dispatches proven inactive by canonical query state:
headlamp starts character-pending, sampled lines reach character-pending after
their first body, analytic lines (`packed mode >2.5`) start character-pending.
Prepare/reduce, actual query order and shaders are unchanged. Independent review
found no correctness issue; 14 candidate host/target tests pass. Explicit initial
0/1/4-state and reducer-error simulation controls remain a test coverage gap.
The change remains isolated and default OFF; it is not a game FPS fix.

Both corrected candidates have exact on/off/rigid and all ten transition images,
same actual relief and asset identities, no GPU errors/texture warnings, and zero
measured buffer/texture allocations or image uploads. Repeated identical asset
loads from recreated owners are deduplicated by full input identity, not by path;
different content for an existing path still rejects comparison.

`tools/rocket-rhi-paired-evidence.mjs` recomputes gates from raw samples and RGBA
readbacks. `tests/rocket-rhi-paired-evidence.test.mjs` tests malformed evidence;
`tests/rocket-paired-capture.test.mjs` revalidates actual retained captures.
Together with local-query evidence tests: 18 pass, no skips. Synthetic tests
alone do not authenticate actual execution; retained owner/provenance logs do.

## Evidence And Next Work

`docs/evidence/rocket-local-query-20261111/captures.json.gz` retains five cohorts,
raw samples/counts, real field bytes, lossless PNGs, input settings, logs, exact
executed source sets and the explicit promotion rejection. Historical source
restoration accepts only Git LF/CRLF bytes matching the original recorded hash.
The final corrected candidate is distinguished from the captured revision.
`tools/rocket-local-query-comparison.mjs` and its evidence tests independently
recompute costs, check compiled query stages, real-light witnesses, transition
images and five-percent median/P95 gates. Missing three-sample coverage stays
false. No failed cohort was repinned or relabelled as a performance success.

Additional archive `docs/evidence/rocket-paired-query-20261111/captures.json.gz`
retains the expanded reference and both paired candidates: 358338 bytes, SHA-256
`a10e29f42401a63295c11f4cc9dd83ca900dab0ec16abfe4ef1c3692e990745e`.
It references authenticated parent blobs from the earlier archive instead of
duplicating unchanged terrain/source data. Historical source hashes are checked,
not repinned. Lossless PNG readbacks reconstruct exact RGBA for verification.

Next: investigate a specific remaining scratch/scheduling cost or the ordinary
browser CPU/streaming frame. Do not rerun unchanged paired candidates hoping for
a favourable tail; do not weaken the five-percent gate. If promoted later,
port the shared optional factory changes
into canonical research/native registration without copying the smaller selected
RHI over the research tree's other sky/optics work. All current jobs/workers are
terminal; no browser tab was touched.
