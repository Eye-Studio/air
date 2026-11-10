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

## Review Correction And Missing Gates

Independent Curie review found a P1 after the last GPU capture: the depth bound
missed three-sample lines at mode 2 and fractional modes 2.5/2.75. It could leave
pending samples and produce black lighting. This bug never reached production.
`a68268ff4` fixes the CPU depth as the maximum of independent canonical demands:
headlamp 1/4/1 at `<0.5`/`<2.5`; lines 1/3/5 at `>1.5`/`>2.5`.
It passes boundary tests with headlamp on/off and 0/4/8 line counts. The GPU
capture still belongs to the earlier `825513665`, NOT this correction.

Thirteen candidate source/host tests pass. Nine actual point-v3 modules passed
Naga before this CPU-only formula correction; Naga is not pipeline execution.
The probe now includes three extra full-RHI cases at modes 2/2.5/2.75 with the
headlamp off. Those expanded cases, paired tail nonregression, full selected
tests/build and native qualification remain pending. Do not enable or deploy
this candidate from the seven-state evidence alone.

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

Next: execute the expanded correction cases and compare interleaved warmed
canonical/query RHI cohorts before promotion. Do not repeat the unchanged fixed
50-stage experiment. If promoted later, port the shared optional factory changes
into canonical research/native registration without copying the smaller selected
RHI over the research tree's other sky/optics work. All current jobs/workers are
terminal; no browser tab was touched.
