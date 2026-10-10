# Inactive Glass Marker Stores

## Candidate And Method

Private dirty candidate based on ed48553e, not a public release. Source:
`shaders/webgpu/ray-glass-transport-builder.js`, `generateGlassContinuations`.
The original active condition `hit.t >= 0.0 && hit.isRing > 0.5` and active
`glassStagePrepare` calculation remain unchanged. Active pixels store the full
528-byte base. Inactive pixels store only `base.isGlass = 0.0`. Expand/lighting
guard the marker before reading aggregates; compose likewise guards its read.
The 3024-byte record ABI and parent offset 528 remain unchanged. Parents are
owned by expansion. No ray count, geometry, optical integration or quality cut.

## Evidence

`tests/glass-base-store.test.mjs` pins active bodies and verifies store scope.
`tools/glass-marker-store-fixture.mjs` extracts actual producer branch and
consumer guard prefixes. It poisons 100 semantic base words and 453 parent words
with finite/NaN bit patterns through three records and five reuse phases,
including exact thresholds and three/one/two-leg transitions. Padding is not
checked. Active preparation math is stubbed: this is ownership, not optics.

Reproduce from this checkout:

```text
node tools/glass-marker-store-fixture.mjs . .air-agents/glass-marker-policy.json
node tools/glass-marker-store-fixture.mjs . .air-agents/glass-marker-omission.json --omit-marker
node --test tests/glass-marker-store-fixture.test.mjs
```

Set `AIR_GLASS_MARKER_GPU_PROBE` to an existing compiled continuation-probe
executable to execute positive and negative GPU tests; without it GPU is skipped.
RTX 3060 Ti / Vulkan / driver 617.14: positive three cases PASS; negative marker
omission compiles then fails numerically (case 0, actual 4, reference 0).
Six focused tests PASS with GPU enabled. Full suite: 978 PASS, one explicit GPU
skip, zero failures. Build and eleven assembly entries PASS.

Supplemental actual transport fixture: 370 cases/24 tiles PASS using the
primary-tree fixture generator and generated flat-water adapters (waterUp,
waterWaveSample, waterWaveCurvatureBound). This does not test real waves or
the new producer and is not a committed reproducible fixture in this checkout.

Same IAB tab 19, localhost 4188, fixed lake night-horizon QA, characterGpuRefit=1,
framePerf=1/gpuPassPerf=1; candidate app.abd1940a75.js/character.76544c8341.js.
All enabled pipelines warmed, console errors empty. Baseline GPU median
8.65 ms/p95 8.91/n120, glass 1.11 ms. Candidate observations GPU median
8.03/p95 8.20 then saved 7.93/p95 8.13/n120; glass 0.39 ms. These are bounded
Windows measurements, not M4 evidence. Sampled 270000 RGB channels outside HUD
match exactly. Output 1280x720; internal resolution/adapter not re-established
for the browser. Primary ignored evidence: glass-marker-20261010 before/after
PNG and JSON. No public deployment or Telegram notification.

## Open Gates

Paired active-glass gate subsequently PASS: same orbit-near route, fixed date,
camera, quality and opt-in refit, baseline built from the same runtime sources
with only the marker-store hunk removed. Baseline ALL ready17:48:38.194Z/errors
empty; saved GPU6.68/p956.95/n120, glass3.21/p953.47 ms, CPU6.20 ms.
Candidate saved GPU6.16/p956.36/n120, glass2.75/p952.95 ms, CPU6.20 ms.
270000 sampled RGB channels outside HUD match EXACTLY. Additional exhaustive
visible scene region y120..700/x0..1279, excluding x<466/y>=225 profiler,
checks 1565592 RGB channels: all exact, zero difference. This closes the scoped
orbit-near image regression, not perfect optics/all scenes/M4/native.
Evidence orbit-baseline.png/json and orbit.png/json. Candidate dist top-level
files restored after capture; browser remains on warmed BASELINE until next
explicit reload, even though served index now references candidate bundle.

Continuation: independent Codex Einstein review found no application correctness
defect, but caught a fixture gap: compose guard presence alone accepted an eager
record read before that guard. The coordinator now rejects any scratch record
index access before expand/lighting/compose guards, with deliberate eager-read
mutation tests. Six focused tests including actual GPU positive/negative PASS
after that repair. Worker closed; no additional Cursor retry.

Same tab switched to fixed orbit-near, characterGpuRefit=1. All enabled pipelines
ready 17:38:54.938Z, errors empty; full GPU median 6.16/p95 6.36-6.42/n120,
glass 2.69-2.75 ms, CPU 6.20 ms. Actual glass torus/ribs/Earth limb inspected;
primary evidence orbit.png/orbit.json under glass-marker-20261010. Historical
5f04 orbit comparison outside HUD: 270000 channels, 2039 differ, max delta 6.
This is NOT an exact paired baseline (different revision/refit settings), nor
a proven orbit speedup. Next acquire same-revision baseline without marker
optimization before accepting active-glass image equality.

Paired baseline construction: preserve candidate top-level dist files under
`.air-agents/glass-marker-candidate-runtime-20261010`, temporarily restore only
the coordinator's prepare-store hunk to HEAD, build, then immediately reapply
that hunk. The restored candidate source SHA256 is
80a536f9cf7359210297e9314de4c515dc5d7aae8d3d9ffb653ae667f82364b5.
Baseline runtime is app.ceefccab62.js / character.76544c8341.js; candidate
app.abd1940a75.js. No other runtime source or assets changed. Browser explicitly
reloads the same orbit-near route/settings, not a new tab or server. While
baseline runs, on-disk source is the candidate and served dist is baseline;
do not infer the loaded producer from current source or dirty revision alone.

The night view primarily tests inactive glass. Broader glass optics/refraction,
gameplay transitions, M4, and native app acceptance remain
open. Cursor review ff8d02ba timed out after 120.718 seconds; no successful
review claim or paid retry. Codex worker produced the scoped ownership fixture;
coordinator fixed a reserved WGSL identifier and independently executed it.
The bounded paired orbit-near active-glass image gate above is now accepted.
Public promotion still requires release provenance and public startup checks.
