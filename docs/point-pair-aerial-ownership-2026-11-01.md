# Canonical Aerial Ownership With Point Transport

## Material Delta

Point-pair transport could not retain the currently deployed aerial-field path
because its host admission required the active transport bank to be full.
This candidate changes that combined ownership contract, not shader math or
sampling. Earlier point-pair-only cost trials were rejected; this receipt does
NOT assign those failures to missing aerial work. Precision QA disables automatic
aerial preparation, so both old arms could be inactive. Combined point-pair+aerial
must be compared against full+aerial, not against an artificially slower control.
It is not an unchanged retry or evidence of an already achieved FPS improvement.
The existing single-point-v3 source retains fine602 and had a positive fixed
frame observation; forced pair-on-v3 was slower. Therefore the ownership contract
also admits strict single-point-v3, so adaptive v3/single and v4/pair selection
can keep the same canonical aerial optimization. Do not force pair on every v3
packet or infer that the pair-only cost rejection has disappeared.

## Implementation

- `rhi/webgpu-pro-pipelines.js::canUseAerialFieldSource` admits full and the
  strictly validated single-point-v3 / point-pair-v3-v4 cohorts while open.
  Overview and parent-fine remain excluded from this new contract.
- `prepareAerialField`, enablement and runtime lookup borrow the existing
  canonical producer/resolve from the full-clear bank. Shader generation, pipeline
  layout, scene ABI, queue ownership and field resources are unchanged. Aerial
  passes are never inserted into the specialized transport pipeline map.
- `rhi/webgpu.js::drawView` delegates source admission to that predicate instead
  of a separate full-only condition. Existing mono/world/water/coverage/shell/
  atmosphere/cloud and cooperative-atmosphere policy gates remain in place.
- Comparison runtime can borrow the same pair from admitted clear point-pair
  transport. Its explicit active-cloud-bank exclusion remains unchanged.

## Invariants

Actual v3/v4 payload validation and owned packet publication remain in the
existing source-capability and RHI transaction owners. Both-eye scene bindings
change atomically with the packet and history generation, not aerial compilation.
`webgpu-frame-targets.js` supplies the current sceneBindGroup to the aerial owner;
`webgpu-aerial-field.js` binds that argument on both passes and does not cache an
old group0. Thus the canonical pipelines are reusable across packet/source swaps
without retaining the old relief buffer or eye uniforms.

A cloud-capable transport bank may persist after the user disables clouds.
Do not ban that bank permanently: ordinary admission uses actual view cloud
demand. Canonical clear preparation may prefetch in a cloud-capable bank, cloudy
views still reject field dispatch, and clear views recover the same prepared pair.
Compiler retirement rejects late preparation/publication; runtime lookup returns
null after stop. Full fallback remains absorbing, with explicit commit/rollback.

## Verification And Limits

Targeted host/RHI suite: 50 passed, zero failures. Includes canonical source and
layout reuse, cloud OFF recovery, stopped preparation, unsupported cohort
exclusion, packet v3/v4/v3 ownership, both-eye publication and history resets.
Independent Codex worker authored four host cases and reviewed production
binding/retirement paths; coordinator integrated source and view-gate test.
`node native/tools/validate-pro-passes.mjs` passes assembly; no WGSL source changed.

First unconstrained full Node run: 3011 tests, 2983 passed, 27 skipped, one
failure in the unrelated point-relief-physics readyKey ten-second wait. Its two
real Jolt scenarios pass in isolation (40.525s, 720 total contact steps), without
changing the test timeout or condition. Full bounded run
`node --test --test-concurrency=4 tests/*.test.mjs` then passes all3011 tests:
2984 passed,27 skipped,zero failures (85.305s). Both logs are retained under
coordinator ROOT outputs/solar-witness-2026-11-01/point-pair-aerial-tests*.log;
do not call the first unconstrained run green or suppress its timeout finding.

This is browser host ownership implementation, not actual combined Earth GPU
image/cost acceptance, startup/FPS improvement, native runtime parity or public
default promotion. Public source policy remains full; point-pair is local QA only.
Next compare combined point-pair+aerial with current full+aerial, retaining the
existing active aerial optimization in BOTH arms. The new v1-only HDR observer
must not be used as exact input attribution for rebased v3/v4 packets; use authentic
resource evidence or keep the quality conclusion explicitly scoped/unverified.

## Expanded Single-Point Contract

Single-point-v3 also retains fine602 and had a positive fixed-frame observation
in the existing decision index, unlike forced pair-on-v3. The predicate now admits
that strict cohort as well. A new actual mocked-pipeline test switches single to
pair to single, rolls back and recommits, and verifies identical canonical aerial
pipelines/layouts with no recompilation or insertion into transport maps.
Targeted aerial host suite:31 pass. Expanded full run with concurrency4:
3012 tests,2985 pass,27 skip,zero fail (87.169s). These are host tests, not proof
of expanded single-point GPU execution.

## Pair-Only Browser Execution

Clean363e8de82241652af3628b2645a34593389120bd build117.2s;
app7b00df5f4d/character7a568b26bd/stylesbe87, observer1452668b11.
Private HTML SHA2f4ad1da80e71f0f52999a7997a431c620a58b9f00c2bdb48f853ce0c1a7d375.
Same Chrome3/tab1570325110, planet-shadows348.309m,788x559, point-pair-v3-v4,
actual v3 packet11,833,716B with fine2332816/point2695220. Actor Jolt and four
photographic layers active. This build predates the single-point extension.

After reflection readiness216.731s, manual canonical aerial preparation succeeds
while point-pair stays active. Producer10732ms/resolve10638ms. Checkbox ON yields
actual aerial selection.active=true, bodyCoverage.8125; no automatic QA request.
Same-frame atmosphere comparison serial130 (generation1,mono slot0) against the
ordinary point-pair atmosphere passes440492pixel pairs/1,321,476RGB components:
zero failed components, maxabsolute.000244140625, maxrelative.0009225092251.
AllRGBA finite; existing1e-4+1%/.01-floor policy unchanged. Console errors0.
This verifies same-frame field approximation/bindings under actual point-pair,
not point-pair versus full whole-scene equality or FPS/cost improvement.

Tracked evidence: docs/evidence/point-cohort-aerial-2026-11-01/pair-{hdr,observer,stage}.json.
ROOT outputs/solar-witness-2026-11-01/point-pair-aerial-{hdr,observer,compiler}.json
and point-pair-aerial-runtime.png retain original observations. Do not repeat
forced-pair-v3 OFF cost tests: their rejection still stands. Next actual runtime
must use adaptive/single for v3 with aerial kept, then v4/pair transitions and a
matched current full+aerial cost control. Expanded single admission needs its own
clean build/runtime verification before default/public promotion.

Expanded clean runtime c3d894d9b6cea6a6264ecc0517400d322614722d builds114.3s;
appbeb6e994db/character7a568b26bd/stylesbe87. Staged only private route/unique
bundles; HTML SHAa7c01ca4b5a14d6079550bcca741109126ff52fc3808802ae168527b0967cc2c.
Pair-only owner retirement confirmed dispose/disposed/current=null/errors=[].
Same tab now starts planet-shadows with reliefPointPair=adaptive (other flags
unchanged). It is the pending expanded-runtime gate, not a completed FPS/default
acceptance. No scene/compiler restart on an observation timeout.

Expanded c3d actual adaptive runtime selected single-point-v3 for the authentic
v3 packet (same11,833,716B preparation SHA7cf7e0d0ed6c9b82ef73c77ff1d88b7a1076e7a178b519aae9c96d5fb8921084).
Reflection readiness117.437s/core32.679s. Manual aerial ON remains active and
same-frame comparison serial151 passes all440492pixel pairs/1,321,476 components,
with the same maxabsolute.000244140625/maxrelative.0009225092251 as the pair run.
Console errors0. Evidence single-{hdr,observer,stage}.json is tracked alongside
pair evidence. This closes one-view SINGLE aerial execution, not v4 movement.

One separate240-submission Single+aerial observation (last120timestamps) is
40.861696ms median/p9542.146202. Source/revision3 stable, actual aerial produce
and resolve each have120samples; ordinary atmosphere is not stacked on top.
Specular21.037056ms dominates, trace5.931008/direct4.390912/Glass2.162688,
field produce1.966080+resolve3.473408ms. WorkloadCertifiedfalse: untracked actor/
rigid/light/texture/refit inputs. NOT a gain versus an old or missing baseline,
not foreground FPS or an Earth performance fix. Retained single-burst.json.

Current full+aerial control starts in the same tab/build/QA pose, cohorts=0;
Single owner retirement verified before navigation. Before obtaining its cost
result, retain the existing C/R/C admission limits: both candidate medians at most
full*1.02 and p95 at most full*1.05, matched shape/input/view and image quality.
Both arms MUST have active aerial produce/resolve, not field OFF in the control.
Do not claim a useful speedup from barely passing no-regression limits or compare
the old forced-pair-only rejected data to this combined method.

Offline native cargo check passes18.32s/52 existing warnings. It validates shared
generated shaders through Naga, not native host point-cohort/aerial scheduling.

## Next Architecture Audit (Not Implemented)

Bounded independent read-only audit found overlapping height inputs but different
surface authorities: `ray-intersections.js::intersectGravityBodyHit` marches global
relief, masks it inside resident patch footprints, then queries explicit tangent
grid triangles. Specular Expand uses traceScene; Solar SKY and Sun visibility use
the distance-only body wrapper and retain both global marching and patch DDA.
The local piecewise-triangle surface shared with physics is not the same as
bilinear/composed radial global geometry. Finding a local hit does not justify
skipping global traversal: nearer uncovered terrain and masked-hit semantics matter.

If the combined cost gate is insufficient, first read existing
docs/source-aligned-mesh-2026-11-01.md and docs/planet-mesh-worker-2026-11-01.md.
Their `engine/terrain/source-aligned-planet-mesh.mjs` cooker and
`planet-mesh-residency.mjs` offer a representation path for a bounded secondary
mesh domain, not the already rejected local DDA-to-one-triangle-leaf-BVH swap.
Any new cheap gate must use authentic retained Expand/Solar rays/current data and
current canonical body results, include grazing/blend edges/nearer uncovered
terrain/normals/material ownership and outside-domain fallback, and time fallback
too. CPU vertex error bounds alone do not certify grazing intersection distance.

## Current Control (Partial C/R/C)

Current c3d full+aerial control completed with the same authentic v3 input SHA,
shape, QA pose and uniformContract. Both field passes have120timing samples;
source/full and tracked revision3 remain stable. Median42.434560ms/p9544.384256,
versus first Single+aerial40.861696/42.146202: ratios.962934/.949575 (~3.71% lower
median observed). First arm passes the predeclared2%/5% no-regression limits.
Same-frame full field comparison serial136 passes with the same extrema as
Single/Pair; no console errors. See full-{hdr,observer,burst}.json and
partial-cost-result.json. This is not a completed C/R/C or an Earth FPS fix.
Full owner retirement verified before starting reverse Single in the SAME tab,
same c3d artifact/flags except cohorts=1. Reverse still pending; do not publish
as default or omit it because the first difference is small and favorable.

Reverse Single+aerial completed: median41.091072ms/p9542.142925, ratios.968340/
.949502 versus current full. Both candidates pass the unchanged2%/5% limits;
observed median improvement3.17..3.71%. All three have identical uniformContract,
stable source/tracked revision3 and120samples for EACH canonical aerial pass.
Reverse errors0. Final result and reverse raw records are tracked beside the
partial result (which remains as the earlier checkpoint, not the final status).
This closes the fixed one-view combined-cost gate POSITIVELY. Do NOT repeat the
unchanged C/R/C or market3..4% as the requested Earth performance solution.
Specular remains about21ms; primary scene/world scalability still needs work.
Moving v4/stereo/native/public admission and complete goal remain OPEN.
