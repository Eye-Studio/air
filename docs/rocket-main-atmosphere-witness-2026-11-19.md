# Rocket Main Atmosphere Witness (2026-11-19)

Independent CURRENT-main regression witness for Rocket `pro-atmosphere`,
separate from any failed shader candidate. Tools/tests only; no runtime source
patch, no commit/merge, no browser tab/server/security/profiler/deploy.

## Verdict

**Ordinary browser Rocket admits `atmosphereQueryBudget=1e-4` at app→RHI→pipeline
for dry clear base/pair banks; that path does not silently fall back without the
transform on ordinary startup or late relief.** Matched GPU harness twins now
exist: budget **0 → 1e-4** Sun0 ground frame **387.12 → 3.01 ms**, atmo
**376.47 → 0.20 ms**; horizon frame **259.78 → 133.10 ms**, atmo
**190.48 → 66.62 ms**; same-frame HDR exact (budget probe raw SHA match,
`failedComponents:0`). Live-tab browser **3FPS** remains **OPEN** (not re-run;
do not claim browser reproduced).

## Artifacts / CLI

| File | Role |
| --- | --- |
| `tests/rocket-browser-atmosphere-budget-admission.test.mjs` | App/RHI/pipeline admission + base/pair/cloud gates |
| `tools/rocket-main-atmosphere-inputs.mjs` | Fail-closed pin loader/contract |
| `tools/rocket-main-atmosphere-witness.mjs` | Prepare / inputs / smoke / opt-in GPU |
| `tools/rocket-main-rhi-timing.mjs` | Donor harness + abs main sourceRoot prepare |
| `.air-agents/main-rhi-sun-sweep-resident-20261119/probe/` | Budget-off sun-sweep |
| `.air-agents/main-rhi-sun-sweep-budget-20261119/probe/` | Budget `1e-4` sun-sweep + same-frame HDR |

```text
node --test tests/rocket-browser-atmosphere-budget-admission.test.mjs
node tools/rocket-main-atmosphere-inputs.mjs smoke
node tools/rocket-main-atmosphere-witness.mjs prepare .air-agents/rocket-main-atmosphere-witness-prepare
```

## Admission trace (production)

| Stage | Site | Ordinary Rocket |
| --- | --- | --- |
| App | `env/browser/app.js` `initRHI` | `ACTIVE_SCENE==='earth'` + `EngineSceneLocation.reliefPolicy` global (rocket default on) + dry + !QA + URL≠0 → `DEFAULT_ERROR` **1e-4** |
| RHI | `rhi/webgpu.js` create | Validates `0..1e-4`; forwards `atmosphereQueryBudget` into pro pipelines |
| Pipeline | `rhi/webgpu-pro-pipelines.js` `compilePass` | Transform iff budget>0, `passId==='atmosphere'`, `worldGeometry`, `!primaryWater`, `!bank.cloudTransport`, `!cooperativeAtmosphere` |
| Builder | `shaders/webgpu/ray-atmosphere-query-budget.js` | Shared `build` / `DEFAULT_ERROR` |

Startup without a relief packet selects **full** clear (`relief-source-policy.mjs`).
Full is absorbing, so a later pair request from full does not switch banks.
Non-full→pair clear upgrades **keep** the transform. Late **cloud** bank publish
is the intentional fall-back without transform while the RHI option may stay
1e-4 (canonical cloud/coop policy). Water / QA / `?atmosphereQueryBudget=0` /
`?globalRelief=0` admit **0**.

**No production admission defect proven** for ordinary dry Rocket clear banks.
Next live-tab step is runtime/FPS verification of the already-admitted builder,
not an app/RHI wiring change.

## Matched GPU probes (harness, not browser)

| Probe | Budget | Owner |
| --- | ---: | --- |
| `.../main-rhi-sun-sweep-resident-20261119` | absent / 0 | pid 7832, exit 0 |
| `.../main-rhi-sun-sweep-budget-20261119` | **1e-4** (`input-settings.json`) | pid 10196, exit 0, 368391 ms |

Adapter both: NVIDIA RTX 3060 Ti / D3D12 32.0.16.2114; warm 4 / measure 16 /
512×320; relief `point-pair-v3-v4` ready. Retained rounded medians (task pin):

| State | Budget 0 frame / atmo | Budget 1e-4 frame / atmo |
| --- | ---: | ---: |
| Sun0 ground | 387.12 / 376.47 | **3.01 / 0.20** |
| Sun0 horizon | 259.78 / 190.48 | **133.10 / 66.62** |

Same-frame HDR: budget probe `hdr-sun-0-{ground,horizon}.json` status PASS,
`raw.canonicalSha256 === raw.candidateSha256`. Display PNG SHAs for those
states also match across the two probe `report.json` image lists.

## Checks run this edit

- `node --test tests/rocket-browser-atmosphere-budget-admission.test.mjs` → **5/5 PASS**
- No GPU / tab / server / deploy

## Limits / unresolved gates

1. Browser Rocket live-tab 1e-4 + steady FPS not re-verified here (**3FPS OPEN**).
2. Assembly/Naga ≠ GPU/visual/FPS. Harness offscreen ≠ ordinary RAF.
3. Horizon remains expensive even with budget (~133 ms frame) — out of ground scope.
4. Enabling clouds later switches to a no-transform bank by design.
