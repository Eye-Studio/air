# Local Emitter Stage Split Candidate

## Scope Before Measurement

Isolated selectedc458 checkout `.air-agents/local-emitter-split-20261111`.
Worker owns only the pure lighting-stage builder and candidate-specific tests;
coordinator owns compile harness, integration and acceptance. Mobile355e83811
remains on research branch; selected checkout is not mobile parity evidence.

The source split targets ambient/emission, headlamp and line emitters in their
existing addition order. Same F32 continuation scratch; no new fields/bindings,
shadow sample reduction, light removal or solar/Beer ordering change. Default
callers remain unchanged. New shaders must prune the other emitter closure;
three filenames containing both closures would not solve compiler complexity.

## Frozen Compile Probe

`tools/lighting-leaf-compile-gpu.mjs` loads actual candidate generator, reproduces
the prior specularLighting SHA8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42,
then compiles canonical and three split modules serially on one actual D3D12
hardware device with the production scene/target/transport layout descriptors.
It does not increase device storage-buffer limits. Unrelated graph files and
scratch layouts must remain exact. One child,600second deadline, no retries or
browser mutation. Record every source/module diagnostic/API wall interval and
the SUM of all three new compilation times, not only the fastest stage.

This is a compile probe, not shader execution or startup acceptance. Order,
driver cache and contention remain confounders; do not call it a cold-cache
experiment or infer full-game FPS. A weak/fast canonical baseline does not prove
a cold-start gain. Pipeline creation success is not a rendering fix. If promising,
next execute same frozen continuation inputs including positive headlamp/line
shadows, emission, misses, unshaded and wet paths before full-RHI cost admission.

No pipeline compilation has been run for this candidate at this checkpoint.

## Preflight And Setup

Candidateee4672b6a:12candidate CPU tests PASS; coordinator validated12 generated
modules through Naga (Direct/Specular, dry/wet,3new modules each). Base modules
16..18KB, emitter modules72..76KB. Pruning removes unused ground-height work
from the new ambient/emission helper, not from default historical functions.
No quality, runtime or FPS acceptance follows from these checks.

Initial owner29156 TERMINAL1/790ms at local-emitter-compile-gpu-20261111:
fixture used default storage-texture limit instead of production's explicit
min(8,adapter limit), yielding invalid pipeline layout before any timing sample.
Its scope was not popped on exception, so exact original layout message was
not retained; preserve that diagnostic limitation. Source/CPU/Naga tests do
not waive this GPU failure. Corrected fixture uses the production texture-limit
request verbatim and preserves standard8storage-buffer device limit; validation
scope now always drains on failure. Fresh capture is
`.air-agents/local-emitter-compile-layout-fixed-gpu-20261111`, session54857.
This corrects setup, not an unchanged attempt to obtain better timing.

## Compile Result (Not Runtime Acceptance)

Corrected owner27356/session54857 TERMINAL0,204977.3274ms, no deadline,
validation or device errors. Actual3060Ti/D3D12 standard8storageBuffers and
requested8storageTextures. Same reproduced81792B canonical source compiled in
100623.9326ms including module diagnostics. Three new sources together took
86975.9331ms: base59.1654ms (pipeline56.9677), headlamp18559.6919ms,
line68357.0758ms. About13.6% lower serial total in this observation, NOT cold
cache statistics or end-to-end startup improvement. Headlamp and line closures
are still far from second-scale compilation. No GPU execution/image/frame-cost
acceptance or production activation. Do not rerun these exact compiles unchanged.

Archive143838B SHA-256
`b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0`
retains initial setup failure, corrected owner, all module/diagnostic/timing
records, actual layout contracts, factory/test sources and corrected harness.
It does not retrospectively provide the initial failed harness's original
source or missing validation-scope message. Compile archive test authenticates
raw modules and recomputes ALL three costs rather than selecting fastest stage.

Default historical output and unrelated source modules remain unchanged.
Next gate is actual continuation GPU output parity (positive lamps/shadows,
misses/unshaded/emissive and wet cases) and real host stage wiring/cost. Further
line/headlamp subdivision should target their visibility-query closures rather
than reducing shadow counts or replacing silhouettes with primitives. Preserve
the existing scratch layout and original summation order. Both workers and
the owned GPU job are now terminal; no duplicate browser session was opened.

## Frozen Dry Execution Probe

AIR_LOCAL_EMITTER_EXECUTION=1 additionally executes the exact four compiled
kernels over identical seeded64record384B scratch buffers. Ten physical controls:
ambient, headlamp clear/blocked, line clear/blocked, both clear/blocked,
shadows off, sampled and hard shadows. Each seed includes opaque, emissive,
miss, unshaded, approximate, character, gravity-body, inactive and reversed-normal
records. Compare COMPLETE scratch bytes, not only colors. Require finite output,
untouched inactive records, positive lamp contributions and sphere-shadow
reductions separately for headlamp and line. Retain all seeds/uniforms/raw outputs.
Same actual production layouts/device limits. No shadow sample reduction.

This is dry compact specular local lighting only: no direct/wet/full-scene,
image/texture appearance or FPS claim. Those gates remain required before
activation. No loop/frame-count retuning after outcome. Compilation repeated
only because this new execution gate needs live pipelines, not to seek faster
compilation timings. One bounded owner; no browser or other GPU process spawned.

## Dry GPU Execution Result

Owner16016/session4080 TERMINAL0,161791.685ms, no deadline/validation/device
errors. All ten complete64record scratch pairs were byte-exact. Independent
archive test recomputes bytes/hashes, checks every non-color byte unchanged,
all inactive records untouched, misses zero, unshaded albedo retained and all
values finite. Positive headlamp/line illumination and sphere shadow reductions
are verified separately; shadows-off restores the clear combined-light result.
All28 fixture resources destroyed. Shader hashes match the previous compile
capture exactly; no substitute kernel or lower-shadow mode was used.

Archive22068B SHA-256
`f312ec6544eb02944db3b914a84825f49d83c8315b183ac78c0ee4be41c5a680`, parent
local-emitter-compile-20261111 pinnedb30d4b32. Two seed/raw-archive tests PASS.
The archived helper,496B uniforms, sphere/line buffers, seed and all20 outputs
permit independent checking. This capture's compile times differ from the
earlier observation; do not replace earlier measurements with its faster
candidate compile or call either a cold-cache/population result.

Limitations: dry384B Specular only; synthetic continuation records, zero terrain/
water packets, no real character triangle occluder, dummy unused textures. The
character material flag is exercised, not the actual astronaut mesh. No wet/
Direct, complete scene image, additional-dispatch GPU cost, browser/NVIDIA
startup, native/Metal/mobile or production activation acceptance. Next cover
wet and Direct kernel paths, then real host stage wiring and matched frame cost;
do not repeat this completed dry kernel capture unchanged.

## Frozen Wet Probe

AIR_LOCAL_EMITTER_WET=1 requires execution mode and builds actual primaryWater
full-source1024B SpecularContinuationPixel modules. Canonical SHA-256
`93ef9d0c164349aeb540c1469d7d24631c0b4853701e8ab94b4b8db2c79844b1`.
Water status declarations0..4 are checked before seeding. Same ten positive
lamp/shadow controls,64records with1/2ray parents, up to4leaves and mixed
waterMode=false parents. Include sky, exhausted, unsupported and inactive
statuses; preserve nonzero waterPath and weight fields. Dispatch Z=4, compare
COMPLETE scratch bytes and finite values, require positive clear/blocked light
witnesses. No looser image/float thresholds or fewer shadow samples.

This exercises water continuation LOCAL lighting, not surface waves, Beer
attenuation/solar/compose images or transparency. Those source files stay exact
but runtime acceptance remains open. Dry tests remain completed and are not
rerun on GPU. Three seed/archived-dry tests PASS before this new wet execution.

## Wet Result: Deadline Failure

Owner6444/session88073 TERMINAL1 at600341.236ms, deadlineExpired=true,
SIGKILL/killError=null. Canonical84883B module93ef9d0c took425826.107ms in
pipeline creation; new base completed, headlamp75414B took53958.184ms.
Line pipeline did not finish before the frozen600second limit. No execution
seed/output/final report exists: wet parity was NOT measured. No completed
cleanup/device-state claim follows from process termination. Do not rerun this
generic wet source unchanged or relabel its Naga success as GPU acceptance.

Archive126280B SHA-256
`3209c209a5d4acb04360c426743d0c220386f5f2baf0c5e2a7ccbc1e94a767ef`
retains owner, diagnostics, partial timing records, all generated modules and
actual harness/helper. Independent test authenticates failure and absent
execution rather than fabricating partial acceptance. Four seed/output-verifier
tests PASS; prior dry data still qualifies its narrow completed scope.

Next source alternative: [method specialization](local-shadow-method-2026-11-11.md).
No quality reduction/default activation; actual GPU and host checks pending.
