# Exact Zero Solar Visibility Guard

## Method

`shaders/webgpu/ray-shading.js:shadeInternal` now evaluates solar atmospheric
color and its radiance addition only when `sunShadow != 0.0`. Directional and
cloud visibility, diffuse lobe, sampling, units, local light and the final
night/city-emission tail are unchanged. No early return or epsilon cutoff.
Nonzero, negative and tiny visibility retain the old path; the predicate does
not deliberately mask NaN. Valid finite optical inputs remain the contract.

All Direct/Glass/Specular continuations derive from this canonical function.
Both browser and native assemble the same source. This avoids a second expensive
solar color/optical-depth query for a fully occluded contribution; it does not
replace actual shadows, reduce rays, remove the planet or change quality modes.

## Evidence

- Independent Codex Locke authored only `tests/solar-zero-visibility.test.mjs`:
  9PASS, canonical and dry/wet split bodies, original visibility ordering,
  preserved night tail, strict-zero semantics and7 rejected source mutations.
  Worker closed; these checks are not GPU execution.
- `tools/solar-zero-visibility-fixture.mjs` extracts the actual shade/leaf/entry
  code via the existing split-lighting fixture. A strict unique inverse creates
  the prior unguarded body, retaining deterministic finite external inputs.
  Zero/.3/1/1e-8/-.3 are tested in all three families.
- Actual RTX3060Ti Chrome GPU:15fixtures/360cases/1890HDR color components,
  maxError0; other record words unchanged, errors[]. No GPU missing-stage
  negative control is claimed here;7 independent source mutations are separate.
  Evidence: `evidence/direct-zero-solar-2026-10-29/solar-zero-gpu.*`.

Reproduce by generating a fresh fixture file with the tool, serving it as
`/.air-agents/split-lighting-fixture.json` alongside
`tests/split-lighting-gpu.html` on a local trusted HTTPS origin. This test
destroys its device after completion; stop the game before opening it in the
existing QA tab. It is shading math/record agreement, not real scene geometry,
foreground FPS, native runtime parity or a controlled cold-compilation result.

## Direct Stage Triage

Unchanged local e5508116/app.cc9ee83512 Earth, gpuStagePerf=direct,
internal788x638, all demanded base/atmosphere ready, clouds/reflectionsOFF.
Recorded120-window GPU38.11ms; Prepare19.63/local0.33/visibility1.77/
solar-color0.66/Compose0.13ms. Primary coverage502744pixels/0unknown,
132497miss/0Ring; report and timing window are nearby, not one atomic capture.
Earlier pending windows showed Prepare35..39ms; do not compare those to full
readiness as an optimization result. Focus/clock/RAF windows are mixed and
medians are not additive. This locates expensive sky preparation; the small
zero guard does NOT claim to solve that dominant nested atmosphere cost.
Actual image is a night scene, not quality accepted. Baseline stage evidence
is retained separately from candidate evidence; normal pipeline boundaries
are not identical to diagnostic per-stage pass boundaries.

Cursor auth/models passed, but bounded source-review7a1ea8ba timed out121.635s
with empty stdout/no edits/no report. No paid retry/report acceptance. Do not
mistake healthy CLI auth for a working model provider. Coordinator implemented
the guard and independently executed GPU checks.

Clean build, native Naga, actual candidate scene and public delivery gates
remain pending at this source checkpoint. No measured speedup is claimed.
