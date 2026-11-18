# Packaged Rocket relief stuck regional-v1 (2026-11-18)

## Verdict

Ordinary packaged A/B never reaches single-point / pair because the **point-relief host is absent** on the static stage. Both arms stay `regional-v1` / `unrequested` / `viewReliefSchema=1`. Fairness pipelines are not the first divergence. Not a QA `reliefSourceCohorts` override.

## Evidence (runtime TEMP, read-only)

| Arm | TEMP results | Final relief | Schema |
| --- | --- | --- | --- |
| control | `%TEMP%/rocket-packaged-fairness-run-control-2026-11-18T15-16/results/` | regional-v1 / null / unrequested | 1 |
| candidate | `%TEMP%/rocket-packaged-fairness-run-candidate-2026-11-18T15-16/results/` | same through ~188s steady | 1 |
| production | `%TEMP%/rocket-production-terrain-profile-2026-11-18/results/` | single-point-v3 → requested point-pair queued | 3 |

- Stage: `%TEMP%/rocket-packaged-fairness-ab-2026-11-18T15-15-51-354Z/{control,candidate}/` — junctions only `assets,pkg,shaders,vendor` (`stage-meta.json`). **No `dist/world-data/**`.**
- Probes (both arms): `tiles-60s/manifest.json` + `relief-10min.json` **200**; harness never probed `/world-data/...`.
- Candidate `hasFairness=true` vs control `false`; relief timeline identical → fairness not causal.
- URL `/ground/?scene=rocket&framePerf=1&gpuPassPerf=1` on loopback: **no** `reliefSourceCohorts=1` → ordinary adaptive, not QA cohort path.

## First divergence (source)

1. Policy defaults point ON for earth/rocket (`env/browser/scene-location.js` `reliefPolicy`; `app.js` passes `detail.point`).
2. Point payload is **not** packaged tiles: `POINT_RELIEF_HTTP_ROOT='/world-data/terrain-detail/copernicus-point-v1'` (`engine/terrain/point-relief-demand.mjs`); loader requires `x-air-world-data` JSON/bin (`point-relief-loader.mjs`).
3. Initial load `required=false`: missing host → soft-return fine parent (`catch` → `return parent`) → packet stays version **1** with fine → `selectReliefSourceCapability` → `regional-v1` (`relief-source-policy.mjs` / `relief-source-capability.mjs`).
4. Later camera loads use `required:true`; after `unavailable=true`, point never publishes → no schema 3/4 → never `requested=point-pair-v3-v4`.
5. Production HTTPS serves the world-data host → first frame already `single-point-v3` / schema 3 (`docs/rocket-production-terrain-profile.md`).

## Checks / evidence classes

| Class | Result |
| --- | --- |
| Source trace | PASS (paths above) |
| Existing TEMP runtime | PASS (both arms + prod) |
| Compile / Naga / full build | not run (forbidden) |
| New GPU/browser | not run (forbidden) |
| Fairness pair-activation | **OPEN** — blocked before pair request |
| Measured perf acceptance | **OPEN** / not this gate |

## Minimal next action

Before any fairness re-run: HTTP-probe `GET /world-data/terrain-detail/copernicus-point-v1/regions/16/{x}/{y}.json` for spawn `23,0` (`pointReliefPlan`) against **production** (expect `200` + `x-air-world-data:1`) vs **packaged stage** (expect `404`). Then stage/proxy that same host into the packaged static root (or reject the fairness package as asset-incomplete). Do not re-tune fairness until schema≥3 appears.
