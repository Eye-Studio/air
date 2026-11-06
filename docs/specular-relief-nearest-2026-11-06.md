# Nearest Opaque Hit: Partial Component Gain

## Decision

QA candidate only. Following actual counter evidence, stop irrelevant global
relief marching after an already discovered nearer opaque object. This reduces
retained-frame Vulkan component cost, but does NOT meet the existing 5% gain
gate against BOTH controls. No activation, production setting or deployment.

RTX3060Ti, same EXE SHA
`95b09e928c1484091922c30cba3d80840c357effd2b8f4efbfe57cbfa07240b8`,
Earth217, 788x559, original five stages and tile schedule:

| Arm | Median GPU ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Original A | 19.074832 | 20.547776 |
| Nearest B | 18.347648 | 19.589120 |
| Original A | 19.663744 | 20.838592 |

Gain 3.8123..6.6930%, p95 improves, control median drift 3.0874%. Do not round
the first gain up to 5% or relax the gate after seeing results. No DX12 cost
matrix after incomplete Vulkan admission. No blind threshold sweep.

20 checked draws per arm, first four retained as warmups, remaining 16 used
for median/p95. Each draw follows 16 untimed reheats and restores the captured
inputs again after reheating; full output poison/readback unchanged. No profiler,
concurrent owned GPU/build job or clock/counter/driver/security changes.
Intervals cover the five-stage Specular component, not browser/full-frame FPS.

All 60 output hashes equal canonical native
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite values. Original browser differences remain 460 halfwords,
max 0.087890625. All children exit 1 under the original strict comparison.
This is retained native-frame identity, not a general/browser quality proof.

## Method And Safety Boundary

`tools/specular-relief-nearest.mjs` transforms only the audited dry compact
Expand module. Immediately before the original body query,
`traceOpaqueSceneResult` stores positive finite `hit.t < 1e12` as an invocation-
private visibility limit; otherwise uses the original 1e12 horizon. Exactly
one reflection ray reaches the root in the admitted source closure.

The root returns miss before its first field query if `tEnter >= limit`.
At the top of each canonical iteration it can return miss when
`t > limit + max(0.1, abs(t)*2e-6)`. No change to `maxT`, `tExit`, stepping,
retry behavior, tolerances, budgets, normals, global root masking, explicit
patch queries or nearest-hit comparison. No extra binding, buffer, queue,
workgroup, metadata, payload or changed stage. The returned far body distance
may differ: this is admitted ONLY because the dry `traceSceneEx` closure
consumes `.hit`. Do NOT generalize to Glass/Solar/atmosphere distance consumers.

Entry rejection is directly justified for finite canonical results: successful
roots cannot precede `tEnter`, and scene replacement requires strict `< hit.t`.
The loop checkpoint is still EXPERIMENTAL: forward nonnegative steps and
opposite-sign finite brackets justify a nonnegative interpolation correction,
but the numeric/range/provider and compiler constraints are not a universal
portable certificate. The extra margin is not itself a proof. Independent
review found no concrete counterexample or retained-input safety blocker;
it explicitly recommended keeping this numeric gate open. Full-source SHA
pins reject all dependency drift before mutation.

## Reproduction

```powershell
node tools/specular-relief-nearest.mjs SOURCE.airspc NEW.airspc
```

Original capture SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Candidate SHA:
`690cdc5d7f6a95970fef30b6e61a6343e0b1193d5959782f15c482dfd6565e92`.
Local raw logs `.relief-nearest-vulkan-{before,candidate,after}-20261106.log`.
Earlier Naga and two-draw Vulkan smoke are not the cost gate above. Large
captures and raw local logs are not production assets or portable receipts.

Independent Codex Fermat reviewed the safety boundary and added
`tests/specular-relief-nearest.test.mjs`: 10/10 pass, including actual Naga
full/single/fused modules, exactly reversible four injections, unchanged
non-root helpers/patch/body-distance chain, payload/stage immutability and
source drift rejection. Selected F32 bracket and positive-step controls pass;
they are experiments, not an exhaustive numerical certificate. Final tool
regeneration must retain the exact measured SHA above. No native source/build
or ordinary shader-bank change was needed for this experiment.

## Next

Counter source: `docs/specular-relief-counters-2026-11-06.md`. Most missed-ray
work has NO prior opaque hit, so this one shortcut cannot remove the dominant
whole cost. Another useful boundary may be a nearer explicit terrain patch,
but ordering/masking, unused body-distance closure and actual cost must be
established independently; it is not implemented here. Do not substitute
reduced terrain detail, budgets or unverified reflection settings for a fix.
