# Glossy Compose Preload Gate

## Implementation
Candidate after89884c74b327c58b2016ebf0b77c70b374d1c970 in scoped
codex/character-gpu-refit-20261010. Full goal remains active; not public deployed.
The measured prior glossy stage is compose3.60ms versus expand0.20ms. Read
docs/glossy-owned-store-2026-10-10.md for the rejected expand-store hypothesis.

shaders/webgpu/ray-glossy-transport-builder.js composeMain retains isGlossy guard
and tests base.applyReflection <0.5 BEFORE passing the full5344-byte record to
glossyStageMix. Disabled pixels read base.baseColor directly. Active pixels keep
the original helper, sampling, weighting, refraction, attenuation, bilateral,
Fresnel and mix math. usePassThrough/staged fallback/atmosphereDist unchanged.
The exact original < predicate matters at equality and NaN: replacing it with
the inverse of > would change policy. Production prepare supplies0/1 flags,
but the candidate does not broaden or reinterpret the original helper predicate.
No new epsilon, LOD, ray cap, proxy shadow or quality setting. ABI, stage order,
12lighting lanes and tile mapping unchanged. Source guard does not itself prove
compiler memory traffic reduction; actual browser A/B is mandatory.

## Independent Review And Tests
Codex Newton the3rd01a1244f-5b40-7eb2-865a-d1cb9e66b21b completed source-semantic
review/no findings and wrote only tests/glossy-compose-gate.test.mjs; then closed.
Five generated-source tests cover pre-load guard/negative policy mutations,
unchanged active helper/output paths, NaN/equality examples, ABI and tile mapping.
Host comparison examples are explicitly not WGSL execution. Full scoped861PASS;
build app53a182a7a3/characterc130c3edeb and pass assembly PASS. Not runtime proof.

## Actual GPU Correctness
Main native/tools/glossy-continuation-fixture.mjs now transplants actual selected
production composeMain, replacing only texture input/output ports. It no longer
uses a handwritten compose duplicate. Native fixture phase is a diagnostic,
not browser/native gameplay parity. Main-only tools/glossy-compose-gate-fixture.mjs
uses selected-root shader/water dependencies and source hashes; these tools are
not yet in a portable clean scoped checkout. Existing scratch seed poisons all6
samples, original production WGSL and independent CPU oracle retained.

Vulkan RTX3060Ti/NVIDIA617.14, existing glass-continuation-probe.exe SHA256
f13ee0437ee558951ef7264f6f334715f4e3b87ea070ceab46218eac6444f955: five actual
pipelines executed144cases/12reused tiles, view16x9/scratch80160 bytes PASS with
unchanged tolerance. Controls include active/disabled glossy, sampling modes,
water terminal leaves and pass-through. This is RGB/alpha equivalence, not exact
all geometry bits, arbitrary invalid flags or a whole lake scene proof.
Executed active-reflection-bypass mutant FAILS case4:0.6 versus0.5196558/exit1.

Compose SHA2565cf624c6726bc6bef350cb5c62b275698bdd62bf90348420310887b54ca7dc8b.
Actual fixture shader SHA2565f6b20492f0039b877d08aacc8fff35479e88fa011386b73a16ef19783c58f6b.
Main evidence .air-agents/evidence/glossy-compose-gate-selected-20261010.json/.log
and glossy-compose-gate-negative-20261010.json/.log. Earlier same-day gate fixture
also passed but lacks the final compose-specific provenance; use selected export.

Reproduce from main working tree with fresh output:
```text
node tools/glossy-compose-gate-fixture.mjs <scoped-source-root> <fresh.json>
native/target/debug/glass-continuation-probe.exe <fresh.json>
```
Repeat with --active-bypass-control and require exit1. Do not alter the tolerance.

## Actual Browser A/B
IAB17 same fixed lab-front seed/world/camera and same URL with framePerf=1,
gpuPassPerf=1, characterGpuRefit=1, gpuStagePerf=glossy. Baseline app4ed32c025c
GPU16.32ms/compose3.60ms. Render640x360/output1280x720, Pro on/DOF off/FG0.
Baseline captured immediately before intentional same-tab reload; main archive
.air-agents/evidence/glossy-compose-gate-browser-20261010/baseline.txt/.png.
Candidate app53a182a7a3 reached gameplay on SAME tab after warmup,120fresh samples
and no query truncation; console/GPU errors[]. Exact saved observations:

| Arm | Scene count | GPU median / p95 ms | Compose median / p95 ms |
| --- | --- | --- | --- |
| Baseline app4ed32c025c | 11560 | 16.32 / 16.78 | 3.54 / 3.87 |
| Candidate app53a182a7a3 | 5927 | 12.85 / 13.04 | 0.13 / 0.26 |

CPU6.40/7.10 versus6.50/7.40ms; no CPU speedup claim. GPU time reduction3.47ms
(about21percent) is local fixed-QA evidence, not M4 or uninstrumented game FPS.
Ray weights/counts/settings identical. Sampled ROI [520,160,1000,610), step2:
54000rear-suit/floor RGB pixels EXACT, changed0/max channel delta0. No visible
change in opaque rear costume/floor; not whole framebuffer/front visor or all
shadow silhouettes. Candidate.txt/.png, candidate-errors.json,
candidate-metadata.json and roi-comparison.json in same main browser archive.
Normal grouped-pass/other-scene/backend timing remains open. Keep M4/native,
ordinary lake/Earth/orbit/storm/all-eye/front-visor/shadow-image gates OPEN.
10ms100Hz capacity not reached. Remaining dominant measured groups are direct
about5.64ms, specular2.75ms and glass2.26ms. Next profile direct with same settings,
not another change to glossy expansion. Preserve the live tab/no duplicate scene.
