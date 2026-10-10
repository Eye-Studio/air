# Actual GPU Pose Producer Chain

Implementation/evidence is in the selected perf-web-release checkout, not the
primary game. No gameplay/default/public deployment/FPS acceptance claim.

Latest browser-owner gate is now closed for producer dispatch/reuse/full authored
poses: `docs/character-pose-browser-2026-10-11.md`. Game consumers remain open;
older OPEN browser references below are historical.

## Numerical Chain

### Current Epoch And Owner Checkpoint (2026-10-11)

The admission failure and isolated-candidate sections below are historical.
The selected checkout now includes `rhi/character-pose-pass.mjs` and bounded
`createGpuBufferRetirementOwner` in `rhi/gpu-buffer-retirement.mjs`. Neither is
wired to gameplay. Cursor's original owner was reviewed/corrected locally;
Codex specialist Russell supplied the retirement utility and 13 focused tests.
No live workers or paid automatic retry.

`engine/character/pose-epoch.mjs` validates exact f32 integer epochs 0..16777215.
Skin frame float37 and support uniform uint25 carry the same epoch. Skin writes
position.w=epoch (NOT homogeneous w); partial reduction checks every vertex's
epoch and writes partial.z=epoch; finalize checks every partial and writes
details.z=epoch/details.w=status. Normal.w and partial.w remain zero. Existing
legacy standalone fixtures use epoch0; the owner uses private monotonically
increasing epochs starting at1 and seeds final epoch/status1 before dispatch.
Never wrap epochs: recreate the pass and reset consumer histories on exhaustion
(about46.6 hours at100 encodes/s). Consumers must use xyz and explicit affine w1.

Actual wgpu24/Vulkan RTX3060Ti617.14 rerun at epoch17: all eight tiny/authored
cases PASS, pose max7.152557373046875e-7/support max4.76837158203125e-7,
finite outputs and untouched guards. `stale-valid` seeds old epoch16 and omits
skin: now FAILS at support word0, not at a fabricated pose mismatch. Diagnostic
`stale-reject` expects status1 and zero model/headlamp: PASS exact. This negative
host-seeded run is explicitly NOT producer proof. Evidence files are local
`.air-agents/evidence/water-wave-invariants-20261010/epoch-*.json`.

Retirement releases superseded slot resources only after queued work finishes;
`retireStatic` evicts assets only with no unsubmitted encoder. Released/aborted
publications must have no future consumers; an aborted encoder MUST be discarded,
never submitted later. Submitted publications are lifetime handles, NOT proof of
valid GPU output or PRESENTED-history admission. Queue fences cannot prove those
caller conditions. Retired strong ownership is removed after confirmed completion
or actual device loss; unknown fence failure retains ownership for disposal retry.

Full `npm test`:1051 PASS/3 GPU skips/0 failures (1054 total).
Actual browser JS-owner compilation/dispatch, complete consumer graph, native
frontend integration, M4 timing and any gameplay FPS improvement remain OPEN.

native/src/bin/character-skinning-probe.rs now accepts optional fourth CLI
argument support.wgsl and optional case.support (128B params, expected result,
partial group count). Skin output binding3 is the SAME GPU buffer as support
binding0. Three separate passes in ONE encoder/submission: characterSkin,
characterSupportPartial, characterSupportFinalize. No CPU pose readback/upload
between passes. Readback only after all passes, for numerical verification.
Both output payloads start NaN-poisoned with16 suffix guards. Shared verification
helper checks finite payload/tolerance and exact untouched guards separately.

tools/character-pose-chain-fixture.mjs builds independent production CPU expected
poses and support expectations from tools/character-support-fixture.mjs. Normal
cases provide static bind vertices/bones/frame uniforms, NOT CPU posed input.
Full authored source uses65,691 vertices and fixed rest-selected headlamp.

Actual wgpu24/VulkanRTX3060Ti/NVIDIA617.14:
- Five tiny cases PASS: identity/threshold/normal overflow/underflow/zero normal.
  Pose exact; support maximum1.1920928955078125e-7.
- Idle.37/run.2/jump.37 full poses PASS:525528 pose words and4132 support words.
  Max pose7.152557373046875e-7, support4.76837158203125e-7.
- Wrong lamp, omitted skin (fresh poison), reversed support-before-skin controls
  FAIL as intended. Legacy single-entry identity and15 sequential-support cases
  rerun PASS after probe changes.
- Full1023 host tests PASS/3 explicit GPU skips. Cargo diagnostic rebuild and
  rustfmtcheck PASS. Not default-Jolt/native game validation.

Reproduce with fresh evidence filename:
```powershell
node tools/character-pose-chain-fixture.mjs .air-agents/fresh-chain.json authored-running
native/target/debug/character-skinning-probe.exe shaders/compute/character-skinning.wgsl .air-agents/fresh-chain.json shaders/compute/character-support.wgsl
```
Modes also identity/threshold/normal-overflow/normal-underflow/zero-normal and
authored-idle/jumping. Controls wrong-lamp/omit-skin/reversed/stale-valid.

## Admission Failure Found

Explicit stale-valid control seeds an OLD finite pose on the HOST and omits the
skin dispatch. This is intentionally NOT a producer-proof run (runner logs it).
Current unstamped support accepts it with status0; whole numeric case unexpectedly
PASSes. Thus finite values/status alone cannot authenticate current frame reuse.
Support must validate a pose production epoch and initialize failure status
before encoding, without per-frame full-pose CPU poisoning/upload. This remains
OPEN and prevents gameplay/RHI admission. Keep this adversarial fixture.

## Isolated RHI Candidate

Cursoradca677d completed167.001s/exit0/three allowed files/no violations, snapshot
968161ff. Files ONLY in selected .air-agents/worktrees/character-gpu-pose-pass-
20261010-adca677d: rhi/character-pose-pass.mjs, its test and doc. NOT integrated.
Driver creates real WebGPU pipelines/layouts, same pose buffer chain, cached
static upload and held reusable slots. It never calls mapAsync or submit itself.
No actual browser driver dispatch/compilation proof; mocks are not numerical GPU.

Coordinator added3 failing regression witnesses to original7 passing mocks:
held publications stayed valid after dispose/loss; encoded loss prevented clean
retirement; alternating vertex/bone dimensions grew allocations57 vs warmed17.
Local fixes now invalidate receipts/inflight on loss/disposal, retain dimension
peaks and store static binding identity in plain slot state (not GPU-object
decoration).10 isolated mock tests PASS; no paid retry. Candidate stays isolated.
Still fix old grown-buffer retirement (currently held until dispose), static
asset retirement, current-pose epoch/status admission, asynchronous validation
failure and actual browser/loss/reuse tests BEFORE integration/default enable.

## Complete Integration Gates

GPU final-model/headlamp must coherently feed raster remap/current+previous,
full BVH, separate reflection triangle prefix, CPU exposure/lens visibility
replacements and frame admission/PRESENTED history. See reviewed byte offsets
in docs/character-gpu-pose-consumers-2026-10-10.md. No full recurring readback,
rest-foot shortcut or stale CPU mount. Jolt/world remain authoritative gameplay.
Measure matched ordinary scenes on RTX/M4 with optics/AA before release; this
numerical chain is not a measured speedup.
