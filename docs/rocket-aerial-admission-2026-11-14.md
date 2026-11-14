# Ordinary Rocket Atmospheric Field Admission Audit

Prior RGB field COST gate is already executed and REJECTED:
`aerial-rgb-cost-result-2026-11-13.md`; quarter-coverage follow-up also rejected
in `aerial-mixed-quarter-result-2026-11-13.md`. The admission math below does not
reopen those gates or justify another unchanged full-RHI trial. The earlier HDR
report's open-cost wording is historical; follow the later result before acting.

Actual ready UI capture is `evidence/rocket-ui-recheck-20261114/current-source-ready.json`.
Decode packed F32 lanes using the actual uniform ABI: camera4..6, center56..58,
radius89, height59, atmosphere48/46, basis72/76/80. Do not mistake bodyCenter.z
lane58 for radius. Coverage uses phase1 to enclose all AA offsets, matching RHI.

The existing angular-disc cost proxy includes48/64cells, fraction0.75. With dry,
clear atmosphere and explicit enabled/prepared inputs, chooseAerialField admits
this camera. That is a COST policy result only, not visibility or error proof.
`tests/rocket-aerial-admission-evidence.test.mjs` replays it from actual packed
inputs. Browser app explicitly excludes rocketMission both at initialization
and adaptive checkbox changes; ordinary Rocket therefore does not request it.

Do not confuse two existing implementations: ordinary `webgpu-aerial-field.js`
is a coarse2D RGB scatter/transmission field with fallback, while the later
camera-volume/demand experiments use separate modules. Their quality/cost
archives are not interchangeable. Volume all-state rejection remains binding;
neither source nor cost admission justifies enabling any candidate by default.

The suspected lineLightGeometry/aerial builder incompatibility was DISPROVEN
before any runtime edit: atmosphere input never contained traceSceneResult.
Both capability values produce identical input, producer and resolve bytes.
The new aerial source test retains that result and rejects altered quadrature.
No field builder fix was needed; no new GPU/compile job ran. Six focused tests
pass across this admission, aerial identity and actual transport-stage sources.
Ordinary Rocket atmosphere26.3ms remains unresolved; next runtime test must name
which field implementation it executes and supply its own quality/cost evidence.

## Later Ordinary UI Observation

On2026-11-14, read the SAME existing Chrome window132696 through Windows
accessibility, without navigation, settings changes or a concurrent GPU job.
URL remained localhost:4196/?scene=rocket&framePerf=1&gpuPassPerf=1, scale2,
render788x559/display1577x1119, mono/free, point-pair-v3-v4 READY/schema4.
Visible/focused panel reported120samples: GPU median231.05ms/P95239.43ms,
atmosphere160.99ms/P95169.74ms, Direct49.15ms, primary12.71ms,
Glass4.19ms, Specular2.36ms; CPU1.85ms/P953.21ms. HUD game clock04:53:16,
height406.4m, throttle0, no flame/smoke. DEM resident, reflections ready.

This is a fresh ordinary runtime observation, not synchronized JSON export,
console validation, a controlled A/B or evidence that one source edit caused
the increase. The advancing Sun/time and source-server provenance prevent that
claim. It establishes the CURRENT dominant pass as atmosphere, not Specular.
Do not keep treating the earlier26.3ms night observation as current-state cost.
