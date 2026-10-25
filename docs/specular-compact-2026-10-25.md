# Water-Free Specular Scratch

## Method And Invariants

shaders/webgpu/ray-specular-transport-builder.js adds a fail-closed compactor
after the canonical five-stage split. ray-pass-manifest.js selects it only for
the explicit immutable primaryWater=false capability. RHI already allocates
scratch from the graph manifest; no new resources/passes/bindings or host override.
Water/default sources remain byte-identical to canonical full stages and use
1024B records. Later incompatible water topology still requires RHI recreation.

No-water SpecularCompactPixel is384B:16B markers +192B unchanged base +176B
single opaque leaf. It removes three water leaves, parent water controls and
duplicate reflected Hit. Expand stores only its fully initialized leaf instead
of copying the entire continuation. Prepare owns its base/markers; local/solar
only own leaf.color. Existing four-Z schedule is retained but compact lighting
returns for gid.z>=1, so only one invocation can write that color.

Trace origin/direction, canonical local/solar shade functions, primary/reflected
Hits, two ordered attenuatePrimaryWater sites, reflection mix/fade and inactive
pass-through stay intact. No sample reduction, distance threshold, primitive
substitute, retrace per stage or optical formula change. Policy guards reject
changed opaque trace/attenuation boundaries instead of silently using stale math.
For128x128 tiles scratch16MiB->6MiB (62.5% less storage), not a bus-traffic claim.

## Verification

Cursor specular-compact-review-20261025-v1-29fe714e completed137.373s/exit0,
correct isolatedHEAD8974afda/no edits or violations. Confirmed duplicate opaque
Hit/leaf fields, two attenuation sites and eager-select risks. Coordinator owns
implementation and numeric/runtime gates. Codex Galileo added only independent
source/ABI tests:9PASS/1SKIP initially; no validator environment or GPU claim.
Coordinator added canonical-policy mutants and numeric fixture tests.

tests/specular-compact.test.mjs covers immutable input, false-only routing,
default/water equality, raw/full/compact rejection, bounds before storage,
single color writer, exact helper bodies, mix/attenuation and stale-policy guards.
Five compact production modules and ten numeric modules pass actual Naga.
Full1300tests/1299PASS/1SKIP/0FAIL,10.49s, focused13tests PASS.
Build app87f91a9ce1 PASS before extra policy guards (WGSL unchanged).

tools/specular-compact-fixture.mjs / tests/specular-compact-gpu.html execute the
actual five entry bodies with canonical shade/mix, deterministic external primary
and secondary geometry. The reference helper retains its canonical opaque
expansion branch; water expansion is outside this fixture. Nonidentity attenuation
depends on origin/Hit, witnessing both sites. Actual Chrome/WebGPU:42pixels over
two distinct frames,168RGBA words, max error0; all five missing-stage controls
rejected, partial tiles/reused NaN-poisoned scratch/errors[]. Not full scene/BVH
equivalence or water-path validation. Initial attribute insertion error and a
fixture float-literal error were caught by Naga and fixed before GPU acceptance.

## GPU Measurements

Same existing Chrome tab, trusted HTTPS4202, fixed Lab qa=lab-front, seed0x414952,
time12.5/dt0, same viewport/pixel scale and explicit GPU character refit.
All base reflection/atmosphere passes READY before rolling120sample observations.
Stage profiling has the required240query pairs and no truncation.

Full / compact stage medians(ms): prepare0.72/0.79, expand3.34/0.85,
local1.51/1.18, solar0.85/0.43, compose1.64/0.59. WholeGPU15.99->11.60ms;
Direct remains5.83ms. CPU~9ms and scheduling tails prevent a100FPS guarantee.
Images inspected/errors[]; numeric fixture equality is not pixel-exact HDR proof.

tests/specular-compact-runtime.html selects only the full or compact Specular
graph on loopback using the same built host; it does not change Direct/water
scene flags. Full reverse-control without per-stage profiling: GPU15.93ms,
Specular8.06ms, Direct5.77ms, n120. Compact group: GPU11.53ms/Specular3.74ms;
second full control: GPU15.86ms/Specular8.06ms. Thus same-host reversible
A/B/A GPU15.93->11.53->15.86ms, each n120. No pipeline stage omissions or
resolution changes. Ordinary local Lab app17947ddaec: all base passes READY,
animated character/movement image inspected, errors[], Menu navigation passed.
HUD about102FPS is an observation, not the controlled timing comparison above.
Publication verified below.
Native/M4/stereo/all-scene limits remain open.

## Publication

Runtime61526f18b7ae000ac5ecfc62116965af62810fcd pushed to main and the release
branch. Source audit clean and production build passed after commit.
Offline cargo check --bin gl-native passed25.83s with existing dead-code
warnings; its monolithic ray compilation is not staged/native runtime proof.
Actions40174325009: build121111627987/deploy121111833551 both SUCCESS.
HTTPS verifier confirmed revision61526f18, built2026-10-25T07:51:28.700Z,
app.e9f7d4b476.js1504455B, character.8e2f5a5163.js835212B, UI asset hashes.
Ordinary public /ground/?scene=lab-room, no profiling/QA overrides: trace,
Direct and Specular local/solar/compose, resolve/output/atmosphere READY;
W/Space animated image and reflections inspected, console errors[], Menu passed.
Public HUD~103FPS is not an A/B measurement or universal performance guarantee.
Left public menu. Owned4202 server stopped/no listener; existing4173 preserved.
