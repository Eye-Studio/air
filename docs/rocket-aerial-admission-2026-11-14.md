# Ordinary Rocket Atmospheric Field Admission Audit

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
