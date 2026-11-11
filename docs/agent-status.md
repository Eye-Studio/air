# Current Agent Handoff

## Goal And Current Work

Full original goal ACTIVE/incomplete: [platform-parity-goal.md](platform-parity-goal.md).
Ordinary browser Rocket/Earth FPS, NVIDIA startup, orbital stars, native/mobile/
XR and broad scene parity remain OPEN. Frozen kernel tests do not close them.

No owned GPU/build/test jobs. Wet combined25264/session4140 TERMINAL0/321.471s:
`.air-agents/local-shadow-method-wet-gpu-20261111`. Fresh canonical304.195s,
combined analytic12.669s.8complete65536B outputs byte-exact, four1024B leaves,
status0..4/path/weight/noncolor preserved, positive lamp/shadow witnesses.
Baseline saved before candidate compile;28resources released/execution, no GPU
errors. Independent raw/source/input verifier PASS, archive112071B/dc60ff16.
Not downstreamBeer/sky/full-water/RHI/FPS/native proof; no unchanged wet retry.
All-method fullRHI14056/session40181 TERMINAL0/31.397s:48RGBAexact/183released,
actual transitions3/0/2/2.5. All median<=1.05, BUT hard0pose0 P95+13.51% and
method2pose1+7.14% FAIL. OFF/no unchanged retry; Specular tail/median attribution
in docs/local-shadow-full-rhi-2026-11-11.md. Archive5936760B/94610a64 retained.
Next inspect Specular variant work/scheduling; no default promotion based only
on initial analytic pass. Initial3 does not restrict later requests to3.
Release preflight seven files
clean against selectedc458; no emitter-split dependency. Selected lacks mobile355;
do not mislabel parity or merge research wholesale. Popper review completed.

Full-RHI dry Lab owner29324 TERMINAL0/17.108s now PASS:12completeRGBA images
byte-exact,94800tri astronaut/two poses, actor107969/shadow135401 positive pixels.
ABBAAB84measured/role/pose: medians4.063/4.129ms match canonical; P95 no worse,
both<=1.05 gatesPASS.147resources released/no GPUerrors/warnings, no recurring
timed allocations/uploads. Visually inspected fixed image. Archive3291354B/
35f8ef10; independent verifier/negative controls PASS. See local-shadow-full-rhi-
2026-11-11.md. This is Labmethod3no-regression, not browser/Rocket/wet/native/
startup acceptance.13focused host/kernel/RHI archive testsPASS.

Popper completed optional RHI integration in
`.air-agents/local-shadow-runtime-20261111`, pushed ce72912ec (de60 parent).
17focused lifecycle tests coordinator-rerun PASS: method-bank keys, cache source
selection, atomic real-frame publication, pending UBO holds/stereo, reflection/
cloud/relief demand catchup, cancellation/errors/draining; default remains OFF.
Lifecycle transitions still CPU/mock evidence; initial dry Lab GPU gate above.
Native runtime/default activation still OFF; next wet and Earth/Rocket gates.

Latest Direct owner29068 TERMINAL0/105.547s:
`.air-agents/local-shadow-method-direct-gpu-20261111`. Fresh canonical96.899s,
combined analytic6.044s, all8complete64record16B scratch outputs byte-exact.
Positive lamp/sphere-shadow witnesses, solarVisibility/miss/ring preserved;
baseline retained before candidate compile;26resources released per execution.
Independent source/input/raw verifier PASS; archive92375B/70a897d9. Eight focused
archive/seed/auth tests PASS incl negative controls. Serial observation, NOT
cold-cache/whole startup/FPS/native/wet acceptance. No unchanged Direct rerun.

Previous owner13276 TERMINAL0/8.424s at
`.air-agents/local-shadow-method-analytic-gpu-20261111`: exactly ONE combined
analytic shader compiled in6.013s (+.018s module). All8complete64record outputs
byte-exact vs authenticated archived16016 reference; no new generic execution
or matched timing baseline.28resources destroyed. Independent raw/source/input
verification PASS; archive56257B/9e3826ab. No extra dispatches/default activation.

Prior GPU session88073 TERMINAL1/owner6444 at600.341s at
`.air-agents/local-emitter-wet-execution-gpu-20261111`: primaryWater full-source
1024B,64parents/up to4leaves. Canonical425.826s, base completed, headlamp53.958s,
line unfinished when600s deadline expired. NO execution outputs/wet parity.
Archive126280B/3209c209; preserve failure, no unchanged retry. No owned jobs.
Prior dry execution session4080,
owner16016 TERMINAL0/161.792s at
`.air-agents/local-emitter-execution-gpu-20261111`.

Current candidateee4672b6a in `.air-agents/local-emitter-split-20261111`
(selectedc458 base): explicit splitLocalEmitterStages Direct/Specular builder.
Base -> headlamp -> line retains F32scratch, bindings/ABI/addition order,
solar/Beer order and default historical output. New base removes dead height
work; pruned emitter closures independent.12CPUtests/12Naga modules PASS.

Compile owner27356/session54857 terminal0: canonical100.624s, all3new86.976s
(base.059/headlamp18.56/line68.36s). One observation, not cold-cache or startup
acceptance. Earlier setup owner29156 terminal1 omitted production8texture-limit
request; preserve failure, do not confuse it with shader failure. Corrected
device keeps8storageBuffers/8storageTextures, same production descriptors.

Dry GPU execution now PASS:10complete64record384B pairs byte-exact, all
non-color fields/unused records retained, positive headlamp+line sphere shadows,
miss/unshaded/emissive/character flags checked;28resources destroyed. Actual
shader hashes match previous compile; no substitute. Seed/raw tests2PASS.
Archive22068B/f312ec65 parent143838B/b30d4b32. NO real character triangle
occluder, wet/Direct/full-scene image or frame-cost proof. Not activated/deployed.
Next cover wet and Direct kernels, then host stage wiring and matched frame
cost. Do not repeat completed dry capture unchanged. Details:
[local emitter split](local-emitter-stage-split-2026-11-11.md).

New source candidate de60e1674 in `.air-agents/local-shadow-method-20261111`:
explicit EngineLocalShadowMethod folds exact selected local method branches,
Math.fround buckets (exact2.5 headlampanalytic/line3sample). No registration or
default change. Kuhn completed/CLOSED.11newCPUtests/20Nagamodules PASS; combined
GPU proof above now PASS for dry method3 only. Analytic line73..76KB ->32KB;
combined78KB. See local-shadow-method-2026-11-11.md. Next actual shared pipeline
ownership/source selection with mandatory F32 bucket match and safe setting
changes, then Direct/wet/fullRHI images/cost before activation. No extra passes
needed for this candidate. Wet reference nonexistent. Retain fresh baseline
outputs immediately before later alternatives; no unchanged dry GPU retry.

## Startup Diagnosis

Actual module/API timeline and independent generation identify distinct leaves:
directLighting96.6s/83770B, specularLighting102.7s/81792B,
specularSolarLighting37.6s/90273B. These are required stages, NOT redundant
variants to delete. Tiny tile pipeline waits overlap transport compiles.
Isolated tiles compile~21/19ms; runtime-bound candidate slower, NOT admitted.
QA AIR_PIPELINE_TIMING records start/end/sourceSHA, not isolated driver CPU.
See [post diagnosis](post-tile-startup-diagnosis-2026-11-11.md) and
[quadrature results](atmosphere-quadrature-reuse-2026-11-11.md).

## Production And Mobile

Last delivered runtime de51440cd276b127984fb0a6c39c5a4c16b52df7,
Deploy43010008247 SUCCESS, public/LAN13files exact. app.c733108ead.js.
Selected checkout `.air-agents/indirect-release-20261109`, HEADc458166de
docs-only successor. Do not redeploy unchanged or send Telegram test duplicates.
[Delivery](atmosphere-admission-delivery-2026-11-11.md).
Budgeted finite atmosphere and valid-dark meter delivered; horizon still~94ms,
not100FPS. Ordinary orbital stars/image and native GPU remain unqualified.

Research branchcodex/packed-light-shadow-release preserves sibling355e83811
physical iOS/Android launch commit.20scoped native packaging/source tests passed
after fast-forward. Mobile docs report Android Lab~2-3FPS, not performance
acceptance. Never publish old selectedc458 as containing mobile355, and never
merge all research experiments into main. Exact reviewed promotion only.

## Retained Rejections

Quadraturec42d1382e OFF: owner12964/session58744 terminal0/406.886s, all HDR/
RGBA exact but5schema3cost/comparability failures. Horizon88.80->87.49ms only
~1.5%; archive443673B/ad91c891. No unchanged retry or gate waiver.
Exact-zero0bf129bdd OFF: owner26008/session32907 terminal0/451.380s, all
HDR/images exact but warm/P95/spread failures. Sky31.13->3.87ms, horizon
88.67->89.19ms; archive2410809B/11c5f500. Earlier short failures retained.
[Protocol/results](sky-camera-zero-protocol-2026-11-11.md).
Metadata variants v1/v2/v3 OFF, no more tuning/retries:
[metadata](camera-solar-metadata-2026-11-11.md).
Actor-local0b919b884 rejected:330->377ms/4changed horizon images.
Solar witness exhausted1024steps without terrain hits: not an occlusion proof.

## Operational Rules

Cursor paid breaker CLOSED after paid empty timeouts; no automatic paid retry.
Codex Mill/Laplace/Halley/Wegener completed/CLOSED; do not spawn duplicates.
BrowserUse absent; prior URL-policy stop must not be bypassed. Do NOT control,
close, navigate or reload user Chrome tabs. Existing HTTPS192.168.2.80:4173
stays; NODE_USE_SYSTEM_CA=1 uses existing trust, no TLS/security bypass.
Serialize GPU work, no terminal/process flood. Native Cargo generation must
not overlap Node snapshot tests. Exact staging; preserve unrelated artifacts.
Update canonical skills/feature-map with methods, evidence and limits.
Older chronology: [history](agent-status-history-2026-11-11.md), not live jobs.
