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

## Clean Candidate And Local Runtime

Selective02c4910ccd1cf28bfa6e44a7a0fd0d93bf7a7ead, parent8a0aab96,
43paths/2093nonasset blobs verified, normal development index preserved.
Clean2377PASS/21skip/2398total49.44s; build103.8s/app.8a33f2d108.js/dirtyfalse;
cargo check offline completed19.42s with52 existing warnings. This validates
generated WGSL through Naga, not native GPU gameplay. Shared pass assembly
also passed. Old frozen hashes are unchanged: tests invert only the exact
GPU-checked guarded block, reject altered/duplicate fragments and retain
separate mutation checks of the new production branch.

Existing local Chrome tab1570324723: ordinary Earth full required base Glass
and atmosphere ready/global DEM+Jolt+three photo layers admitted/errors[].
Snapshot serial598/gen1/internal788x638:361582valid/141162miss/0unknown,
14447character/120738body/226397ordinary/0Ring. Actual image retains the old
night/overbright-actor issue; not final quality acceptance. Different random
props, camera settling, time and clocks prevent comparison to earlier stage
medians. Glass solar146.972s remains minutes; do not claim a cold-start fix.

Earth->menu->Lab; reflectionsOFF->ON/all five Specular stages ready, image
inspected/errors[]; Lab snapshot502744valid/0miss/0unknown/16430character.
Original reflectionsOFF restored, finalmenu/errors[]. Local candidate evidence
has `candidate-*` prefix in the same directory. No native app was launched.

Main push02c4910c succeeded2026-10-29T19:09Z. Public delivery/CI acceptance
is still pending here; do not confuse pushed main with served build-info.
Local HTTPS4173 uses02; previous e550 diagnostic build retained at
.air-agents/dist-before-solar-zero-02c4910c. The older accepted930 artifact
is separately preserved at .air-agents/dist-before-primary-hit-5e763483.

## Public Delivery Accepted

Deploy40937480879 completedSUCCESS. Independent verify-web-release checks
confirmed exact HTTPS runtime02c4910c, app.87d554f350.js, character.257f32306f.js,
landing/game HTML references and declared UI asset hashes. Existing public
Chrome tab1570324720 was reloaded only from menu, then ordinary Lab reached
base/Specular/atmosphere readiness. Actual image and errors[] captured; normal
menu return/errors[] pass. Public diagnostic panel count0: loopback tooling
does not appear in the ordinary public UI. Evidence prefix`public-*` in the
same directory. No new tab/server/native app or extra Telegram test was used.

This accepts delivery, shader math and scoped ordinary startup, NOT a measured
FPS gain, first-cold compilation fix, public Earth quality or native gameplay.
Later documentation-only main commits must not be mistaken for another
runtime deployment; served build-info should stay02 until a new runtime release.
