# Indexed Glossy Composition Release Candidate

Based on remote main25ab7c99, branch codex/glossy-compose-release-20261016.
This isolated patch does not include the coordinator's unrelated water,
physics, orbital or indexed-expansion experiments.

## Method And Invariants

ray-glossy-transport-builder.js derives read-only indexed sample/blur/mix
helpers from the unchanged value oracle. Compose passes recordIndex rather
than copying the5344byte pixel and sample arrays. Retains the no-reflection
fast path, tile-local scratch, layout, stage ordering, ray counts, all weights,
Beer operations and blend order. Existing aggregate expansion is unchanged.
The helper selector removes unused value functions from compose and keeps
stored helpers out of the other modules.

Quality>0.5 consistently selects glossy; roughness>=0.02 belongs to glossy,
not both specular and glossy. Corrected the two original boundary predicates
and glossy builder policy guard together. No quality enum or UI default change.

## Reproducible Source Checks

node --test tests/glossy-compose-gate.test.mjs tests/glossy-compose-storage.test.mjs
node --test tests/reflection-stage-helper-scope.test.mjs
npm test
npm run build

Storage tests reconstruct every value helper byte-for-byte, check compose-only
read access, tiled agreement and eligibility boundaries. Scope tests retain ALL
old independent projection hashes: reverse only the intended storage mapping
and boundary changes before comparing historical projection bytes.
Full suite1070tests/1069PASS/0FAIL/1SKIP,8.414s. Build app.d7210afb9b.js.
Independent Codex review found no source issues and reran15projection/storage
tests. Review is not an independent GPU/image/performance run.

## GPU Evidence And Limits

Coordinator captured all21actual browser Pro factory modules from this clean
source root; all pass pinned Naga24. Actual captured glossyCompose Vulkan
pipeline/layout validation passed. Capture hashes identify exact modules.
These are compilation checks, not scene rendering.

Actual144case/12tile/poisoned-scratch numerical GPU probe passes using the
clean source's exact optical functions and a synthetic opaque-water control
adapted to its legacy Hit. This checks composition arithmetic; it does NOT
execute this branch's real field-side water launch callbacks. The direct full
water fixture remains unsupported by the old diagnostic callback contract.
No CPU expected colors or numeric tolerances were loosened.

Earlier coordinator-primary native Lab measurements observed compose23.686ms
to0.387/0.408ms with raw scene HDR bit-identical. That source has other renderer
differences; do not claim these timings as clean-branch/browser/M4 results.
Ordinary foreground image/performance, real water-launch integration, native
parity and the10ms total-frame target remain open. Do not deploy from source
tests alone. A feature branch push is NOT a main/site deployment.

Detailed coordinator archives are under its ignored .air-agents directory:
glossy-clean-release-{before,after}-20261016 captures,
glossy-clean-release-{naga,pipeline}-20261016.log,
glossy-clean-release-controlled-gpu-20261016.log. Preserve failed earlier
fixtures rather than rewriting their hashes or using them as passing evidence.
