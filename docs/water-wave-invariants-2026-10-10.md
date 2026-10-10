# Water wave per-ray params candidate (2026-10-10)

## Scope

Bounded candidate in `shaders/webgpu/ray-water.js`: avoid recomputing
`windAngle`, energy, per-band axis, amplitude and `omega*uTime` on every
`intersectWaterSurface` iteration/refinement sample. CPU `sampleWaves` is
unchanged. Packet ABI, band count, root step/refinement/admission predicates,
normals and iteration budget are preserved.

## Method

- `WaterWaveParams` holds `energy`, `axis[]`, `amplitude[]`, `omegaTime[]`.
- `waterWavePrepareParams()` builds them once per ray (after energy gates).
- `waterWaveSamplePrepared(xz, params)` evaluates each band with
  `phase = k * dot(axis, xz) - omegaTime + phaseConst` (same left-associative
  order as before; no phase recurrence, LUT or sample reduction).
- Exported `waterWaveSample(xz)` retains its original generated body for
  `waterContains` and other callers. The worker's prepare/sample wrapper was
  corrected by the coordinator after an actual GPU comparison found small drift.
- `intersectWaterSurface` prepares once (`waveParams`) and uses the prepared
  helper for both loop and refinement samples.

## Checks (this worktree)

- `node --test tests/water-wave-invariants.test.mjs` — 3 PASS
- `node --test tests/water-launch-path-accounting.test.mjs` — 8 PASS
- `node native/tools/validate-pro-passes.mjs` — OK all passes assembled
  (assembly / unresolved names only; not Naga/GPU/visual)

## Limits

- No measured GPU/frame speedup; drivers may already hoist uniforms.
- Assembly/Naga success is not GPU dispatch or visual validation.
- Runtime lake/optics/FPS acceptance remains with the coordinator.
- Not storm breaking, spray, wetness or production enablement.

## Independent Integration Evidence

Cursor job water-wave-invariants-20261010-5e97d996 completed134s, three allowed
files/no violations. Codex Pasteur read-only review found no application defect,
but direct prepared-sample and independent-baseline GPU coverage gaps. The
coordinator added tools/water-wave-paired-fixture.mjs and corresponding tests.
No paid retry or duplicate implementation worker.

Actual Vulkan RTX3060Ti/NVIDIA617.14: initial216-ray wrapper comparison failed
68cases in standalone samples, max absolute component difference7.45e-9;
intersection distance/normal numeric differences zero. Do not call it exact.
Retaining original standalone sampler then passed216 bitwise ray/sample cases.
Final288-case corpus includes storm0/.15/1, wind0/4/12/20, time0/12.5/10000,
two wind directions, budgets128/256, radii50/100, level0/.2, translated/rotated
frames, down/up/oblique/grazing/near/disk/outside/horizontal rays.
Both actual shader generators execute in one invocation. Standalone samples and
intersection results compare bitwise. Direct prepared samples are finite and
within absolute1e-7 (meters for height; dimensionless for slopes); zero energy
must return exact numerical zero. This bound is explicit, not bitwise acceptance
of arbitrary prepared samples. Root predicates and quality settings unchanged.
Final positive288 PASS; independently corrupted normal compiles five pipelines
then fails expected zero-failure oracle. Focused GPU test3PASS/no skips.

Reproduce: set AIR_WATER_WAVE_GPU_PROBE to existing glass-continuation-probe.exe,
AIR_WATER_WAVE_BASELINE_ROOT to the preserved pre-change source root, then
node --test tests/water-wave-paired-fixture.test.mjs. Probe is generic buffer
execution under direct-v2 ABI352/816B; this is not a direct-light optics fixture.
Baseline source snapshot under selected ignored evidence water-wave-invariants-
20261010/baseline, hashes embedded in fixture JSON. General suite1001PASS,
three explicit GPU skips; assembly11PASS/build4844433d9d/character644b5c442d.
Reflection emitter historical hashes remain unchanged: only exact full wave
module substitutes tracked fixtures/water-before-wave-invariants.wgsl.

Existing IAB2/tab19 intentionally reloaded once from aaecc4b270 to4844433d9d,
same fixed Lake QA/grouped settings. Baseline image/settings saved under primary
ignored evidence water-wave-invariants-20261010. Latest observed live compilation
specularLighting after completed glass stages, errors[], no rendered frames yet.
Do not restart a live compile.
Measured speed, complete browser pipeline/image acceptance, M4/native/all-scene
acceptance remain OPEN. Candidate private, no public deployment.

## Warm Runtime Decision

Subsequent same IAB2/tab19 reached full gameplay after atmosphere ready
2026-10-10T20:04:44.648Z; actual loaded4844433d9d/character644b5c442d, errors[].
QA scene/date/camera/waves/resolution/quality unchanged. Reload reset direct
diagnostic to split; coordinator explicitly restored grouped before comparison.
Split120: GPU9.24/p959.70, direct prepare2.49/light2.03/compose0.39ms.
Grouped120: GPU9.24/p959.63, direct4.85/p955.18, CPU6.20/p957.41ms,
scene interval9.50/p9510.53ms. Saved baselineaae grouped120:
GPU9.24/p959.57, direct4.85/p955.18, CPU6.20/p956.90,
scene interval9.45/p9510.30ms. NO measured warm-frame benefit in this scope.

System.Drawing RGB comparison baseline.png/candidate.png at
x[480,1280),y[180,580),stride2:80000pixels, zero different/maxdelta0/mean0.
Excludes changing HUD; not HDR/fullframe/underwater/shore optics acceptance.
Evidence primary ignored water-wave-invariants-20261010: baseline.json/png,
candidate-split.json,candidate-grouped.json,candidate.png. Current same tab
holds484 Water shaded/Direct grouped/Specular grouped, no restart needed.

Production decision: DO NOT promote this as a performance fix. Keep private
candidate/probe evidence; no further invariant-hoisting micro-experiment without
a different measured bottleneck. Prepared-parameter source alone does not prove
less GPU work; the driver may already hoist. Move to shared GPU character pose
production plus complete consumers instead. M4/native/all-scenes remain open.
