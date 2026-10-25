# Full-mesh GPU refit on the current release branch

Current selection contract: docs/character-shadow-settings-2026-10-25.md.
CPU remains default, but GPU is now selectable in normal browser settings;
the historical URL-only description below is superseded. Native/default-GPU
and broader adapter/scene acceptance remain separate gates.

## Scope and implementation

Port of isolated06b6ca99 onto10f21c7, not the donor's newer GPU-skinning/render
experiments. CPU remains default; explicit characterGpuRefit=1 enables the
candidate. With framePerf=1 its checkbox switches CPU/GPU on the same device.
No mesh reduction:65691 vertices,94800 triangles,189599 nodes,17 reduce levels.

engine/character/shadow-bvh.mjs privately owns topology; shadow-gpu-plan.mjs
validates immutable plan/dispatch/output capacity. shadow-gpu-input.mjs checks
finite transforms. engine/character/index.js exposes current mutable pose/UV/model;
rhi/character-shadow-refit-pass.mjs snapshots them, seeds topology once, encodes
reset/transform/leaves/deepest-first reductions before all ray consumers.
CPU uploads invalidate GPU output ownership before reuse. No CPU GPU readback.

shaders/webgpu/character-shadow-refit.js is the shared kernel source. Browser
module exposes refit/admission owners; rhi/webgpu-scene-buffers.js retains the
negative-node-count ABI and separate GPU output region. Frame admission uses
engine/render/frame-buffer-admission-source.mjs and existing water admission
machinery to retain previous display/history on overflow. Targets allocate its
two admission textures lazily. Browser cancellation still closes Pro admission,
drains started compilers, then fences refit/admission before borrowed scene
buffers/device retirement. Failed fence retains resources for explicit retry.

Additional local hardening: refit pipeline initialization drains all four
sibling compilers on rejection, including synchronous factory throws; unit
test holds the remaining promises and error scope. This changes no WGSL.
Presenter retires stale pass rows only with a complete non-truncated inventory;
mode switches reset character subset histories. These two final refinements
were added after the browser build below; do not claim their changed paths
were exercised by that older loaded bundle.

## Source and numerical verification

Full993 tests:992PASS/0FAIL/1SKIP; assembly validator passed. Full test includes
topology mutation/isolation, plan limits, mutable input, ordering, CPU/GPU
producer exclusion, alias-compatible CPU refit, retirement retry, constructor
drain, scene cancellation and opaque-scene topology guards. Tests extracted
from RHI receive its actual new dependencies, preserving original assertions.

Vulkan numerical execution used the existing probe executable, SHA256
c1ff214f6c7f64f64996531c07b9fba3c34872c222515039d74416c3ba93884f.
RTX3060Ti/NVIDIA617.42, wgpu24 Vulkan; both small and authored fixtures passed
with reused buffers/two bases, bounds containment, UV/pad bits, poison retention,
overflow and recovery. Five executed mutants were rejected: UV corruption,
clamping, signed-zero loss, absent reset, absent reduction. Reproduce through
tools/validate-character-refit.mjs <probe.exe> <fresh-evidence-directory>.
Archive selected .air-agents/evidence/gpu-refit-port-20261015, completed
2026-10-14T23:56:38.535Z. This used an existing executable, not a new Cargo build
or native game integration. A fresh checkout still needs that probe build/source
environment; do not count the external executable as packaged production code.

Cursor review f31f288b completed152.502s/exit0/no changes or violations. Correct
snapshot confirmed both transmission filtering and refit/compiler drain.19
focused tests passed; no actionable adaptation finding. Later constructor-drain
and profiler refinements have coordinator tests, not that review's coverage.

## Actual browser A/B/A

Loaded app46826ee3fc/characterdda850758a fully ready at2026-10-15T00:01:24.685Z.
Existing QA2716/browser3, no extra tab/device between arms. Fixed Lab1280x720,
internal640x360, same camera/time/pose/settings, complete reflections and
shadows. GPU before scene1331; CPU scene1774; GPU after scene2392, all n120.

Medians (ms), GPU-before / CPU / GPU-after:
- CPU total14.85 /20.30 /17.65.
- CPU packet0.45 /7.50 /0.40; CPU BVH7.00 only in CPU arm.
- CPU encode-submit7.25 /5.30 /8.00.
- GPU total13.63 /11.34 /10.62; refit0.52 /inactive /0.39.

Large focus/scheduler tails (including1s intervals) prevent a stable total FPS
or causal GPU speedup claim. Packet offload is directly witnessed, not a7ms
total-frame saving. CPU-arm refit row n4 was stale asynchronous history in the
loaded presenter; final source's complete-inventory retirement fixes that
diagnostic bug. No background native probe ran during browser arm captures.

Primary .air-agents/refit-port-{GPU-before,CPU,GPU-after}-20261015.json/png.
CPU compared to BOTH GPU screenshots:381950 visible RGB pixels (including full
character) exactly equal. UI exclusion rectangles [0,0,190,135],
[220,0,1100,100], [800,0,1280,720], [0,490,480,720]. Not unoccluded HDR, animated
motion, all angles/reflections, ordinary gameplay or stereo acceptance.
Captured errors empty. Ordinary GPU-owner Menu exit passed, toggle removed,
viewport override reset. QA is idle Menu, no admitted compiler remains.

## Remaining gates

Update2026-10-15: final appa06bfba384/character743392b617 ordinary Lab fully
ready00:11:44.823Z, errors empty, exterior suit/visor visible, Menu exit passed.
Late warmed120 samples GPU7.86/p958.39ms CPU6.60/p957.20ms at internal640x360.
Not matched all-scene FPS proof. Keyboard-jump attempt unavailable (no CUA;
canvas press timed out), so movement/jump acceptance remains open. Earlier
pending final-host paragraph below is historical, not a live compiler to restart.

Final-host refinements need fresh browser execution; ordinary animated
Lab/Lake/Earth/orbit, movement/jump, failure/recovery and native/M4/default
activation remain open. Current source does not establish native game GPU
refit, MetalFX or100Hz. Keep current CPU fallback and original geometry/optics.
Persistent document GPU ownership/in-page scene lifecycle remains separate work.

Final source builds appa06bfba384/character743392b617. Same QA2716 now admitted
an ORDINARY lab scene (not fixed QA), characterGpuRefit=1/framePerf=1/gpuPassPerf=1
on trusted localhost4196. Preserve this compiler; it is the final-host and
ordinary movement check, not a second accepted result. Temporary viewport1280
must be reset after it finishes. Do not reload merely because observing times out.
