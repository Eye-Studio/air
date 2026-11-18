# Rocket relief: staged pair-core publication (feasibility)

Read-only audit of `rhi/webgpu-pro-pipelines.js` `reliefTarget` / `prepareReliefSourceCapability` / `commit` and render selection. No product/GPU edits this pass.

## Verdict

**REJECT** live staged publication of a `point-pair-v3-v4` **core-only** bank while a compatible reflection graph is still missing, when the live bank already exposes reflection lighting.

**ACCEPT (already supported):** keep `activeBank` on the old capability until the target bank mirrors the live pass set; only then `commit()`. That retains stable output.

## Call path

| Step | Behavior |
| --- | --- |
| Host | `webgpu.js` `prepareGlobalRelief` → `prepareReliefSourceCapability(capability)` when packet selects a different capability |
| Target | `reliefCapabilityTarget` → `reliefTarget` → `bankFor(cap, cloudDemand\|\|active.cloud)` |
| Ready | `reliefBankReady` = every `requiredCloudPasses()` id present on **target** |
| Live switch | `commit()` requires `isReady()`; swaps `activeBank` + `{pipelines,transportGraphs}`; bumps `reliefPublication` |
| Retain | Until commit, `reliefSourceCapability` / dispatch stay on previous bank; `rollback()` restores prior bank if generation matches |
| Frame | `markReliefPublication` → next real `consumeReliefPublication` forces `frameAlpha=1` / motion reset |

## Minimum target leaves

`requiredCloudPasses()` = unique(`corePassOrder` + optional glass/clouds/indirect-reconstruction + **`Object.keys(activeBank.pipelines|compilePromises)`**), minus aerial/primary-sky-direct filters.

Dry world `corePassOrder`: `trace`, `direct` (expands to direct transport stages), `resolve`, `output`, `atmosphere` (+ `transmissionFallback` if lazy).

If live single-point already compiled `specular` (etc.), those ids are **required on the pair bank before ready/commit**. Pair-core alone is not a publishable ready state in that case.

`compileReflectionPasses` always compiles into **activeBank**; pending-pair reflection leaves are filled by `ensureReliefBank` mirroring, not by a separate staged core publish API.

## Render selection risk

`getDispatchPlan` (`dispatchPipelines()` = live `pipelines`):

1. full `reflectionPassOrder` if `hasReflectionPasses`
2. else atmosphere-only (worldGeometry)
3. else `trace/direct/resolve/output`

Early core-only pair commit while specular still absent ⇒ path (2)/(3) **withdraws** stable specular lighting users already had on single-point. Coherent early target would regress.

## Schema-dependent consumers

- Packet select/assert: `engine/terrain/relief-source-capability.mjs` (`selectReliefSourceCapability`, `assertPointPairReliefPacket`); host upload/prepare asserts in `webgpu.js`
- Stale guard: prepare commit without source txn rejects capability mismatch vs packet
- Aerial admission: `canUseAerialFieldSource` allows pair, but aerial pipelines stay on full-clear bank
- Fusion gates: `pointSampleFusion` / `globalSupportStep` **single-point-v3 only** (pair bank does not inherit)

## Checks / open gates

| Check | Result |
| --- | --- |
| Source trace (this report) | done |
| CPU fixture retain-until-commit (`tests/aerial-field-host.test.mjs` reflection fairness) | existing; not re-run |
| Naga / GPU / visual / FPS | **not run** |
| Live pair activation with mirrored specular before commit | **OPEN** (runtime gate) |

## Concrete decision

Do **not** ship a product path that commits pair core before compatible reflection readiness. Use existing prepare→ready→commit; leave old bank live until `reliefBankReady`. No ABI/unit change required for that retain policy.
