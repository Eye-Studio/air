# Optional glossy reflection admission

## Implementation and invariants

Glossy blur is separate from base specular/glass/indirect/atmosphere readiness.
`rhi/webgpu-pro-pipelines.js` supports strict boolean skipGlossy (default false
for unchanged callers). Base-only compilation/readiness excludes the four
glossy stages; dispatch replaces their logical node with glossyCopy.

`rhi/webgpu-frame-targets.js` encodes fxTemp -> fxScratch copy at that exact
position before indirect. Both RGBA16float textures and ALL four channels are
preserved, including atmosphere distance alpha. Only fxTemp adds COPY_SRC and
fxScratch adds COPY_DST. Physical view offset uses the same f32/truncated
eyeOffsetX as shader pixel indexing, not the view slot. Positive integer extents,
nonnegative integer offset and target bounds are checked before encoding any
pass in this dispatch chain. Existing views have y0. No aliasing or scratch
transport allocation is needed for the copy node.

`rhi/webgpu.js` tracks base and optional jobs independently. Base compiles first;
optional demand shares one queued job. Disabling does not cancel already
submitted WebGPU compilation, but dispatch immediately uses the copy. While
optional work is unavailable, ready base reflections remain rendered instead
of returning to the no-reflection preliminary image. Disposal fences both jobs
and blocks queued admission after close/abort.

Eligibility matches f32 uniform comparisons: forceGlossy OR NOT(enable<.5 OR
blur<.5), including conservative NaN behavior. The game passes initial demand
from actual settings; generic callers default conservative true. Recognized
loopback QA can force the old full path using glossyPass=full; the public query
cannot disable requested features. No active shader algorithm/source changed.
Native still executes its previous complete chain; optimization parity pending.

Failed lower compiler promises are evicted only if they are the matching failed
attempt; successful stage pipelines stay cached. RHI failures are sticky records
(including falsey rejection values), not automatic per-frame retry loops.
Explicit ensureReflectionPasses({retryFailed:true}) retries. Frozen compilation
status and one-time console diagnostics expose errors; a user-facing retry
button is not part of this milestone (scene recreation remains UI recovery).

## Checks and review

Frame-target Cursor56f8cb61 completed202.856s/exit0, two allowed files/no
violations. Coordinator strengthened zero-size rejection and integrated queue,
readiness, settings and retry policy. Cursor925b56a1 broader review timed out
150.87s with no output/result; NOT counted as acceptance and no paid retry.
Separate authorized Codex Dewey async audit found pre-existing rejected-cache
P2; coordinator fixed it with real-factory partial-stage retry regression.
Targeted follow-up found no remaining actionable async ownership/error-state
issue in scope; no independent runtime/FPS claim. Reviewer closed.

Full1021/1020PASS/0FAIL/1SKIP, web build and assembly passed. Tests cover f32
thresholds/NaN, local QA override, missing-demand rejection, base/full upgrade,
sticky failure and concurrent explicit retry coalescing, falsey errors, abort,
queued admission after disposal and fencing admitted optional work. Actual
Pro factory proves failed lighting retries twice while prepare/expand reuse
their successful pipelines. Texture tests cover right-eye/odd/edge extents,
invalid-before-encode, resize/new handles, disposal and zero glossy allocations.

## Actual GPU evidence

Same Chrome3/tab2724/trusted4196,1690x1160/internal845x580, seed/time/pose fixed,
full ray/reflection/shadow paths and GPU-refit opt-in; no viewport override.
Early app6f339 Off has twelve stages, ZERO glossy compilation;1584450visible
RGB pixels match the pre-change frozen Lab image exactly outside original UI
masks. UI On compiled each of four stages once, Off made no new jobs. Close Lab
view showed no eligible visible glossy variation, so not claimed as active
effect evidence. Raw .air-agents/glossy-demand-{off,on,restored}-20261015.json/png.

Final appf6b2a5a564/character743 adds failure policy. Wide lab-light-radiometry
Off all base stages ready01:51:34.334Z; UI Poisson On compiled the four stages
once at01:54:08, no errors,6282visibleRGB pixels changed (max202). Restored Off
matches its initial1584450visibleRGB pixels EXACTLY; ordinary Menu exit passed.
Raw primary .air-agents/glossy-final-wide-{off,on,restored}-20261015.json/png.
Final forced-full baseline on SAME f6b bundle all sixteen stages ready
02:00:50.748Z;1584450visibleRGB pixels EXACTLY equal to final wide Off copy.
Errors empty and ordinary Menu exit passed. Raw primary
.air-agents/glossy-final-wide-full-20261015.json/png. This is direct execution
of the original four-stage transfer policy at identical settings, not merely
a comparison against a mocked copy or a different renderer revision.

At845x580/35tiles this avoids140glossy compute dispatches per view and initial
scratch allocation5344B*128*128=87556096B (83.5MiB). This is derived allocation
and command evidence, NOT nvidia-smi VRAM measurement or measured FPS savings.
After a user enables blur, scratch stays cached until resize/teardown; disabling
stops dispatch but is not a claim to immediately free that memory.

Background~1Hz scheduling/low GPU clocks still preclude a fair foreground frame
speedup. Cached millisecond shader timings are not cold-start guarantees. No
native/M4, active-primary-glass/water, stereo GPU or broad motion acceptance
implied. Residual combined full-RHI/real-compiler fault-injection integration
coverage remains beyond the split lifecycle/real-factory checks above.
