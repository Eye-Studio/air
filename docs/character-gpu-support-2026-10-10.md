# GPU Character Support Core (Foot-Min + Headlamp)

Optional current-pose foot-min reduction and headlamp finalize kernel.
Not gameplay-enabled. No default host wiring, FPS claim, or consumer swap.

## Ownership

| Piece | Path |
| --- | --- |
| Shared WGSL | `shaders/compute/character-support.wgsl` |
| Immutable 128B packer | `engine/character/gpu-support-packet.mjs` |
| Focused host tests | `tests/character-gpu-support-packet.test.mjs` |
| Pose producer (input) | `shaders/compute/character-skinning.wgsl` posed `{position,normal}` stride32 |
| CPU semantic oracle | `engine/character/index.js` `snapModelMatrixFeetUpOnly` / `getHeadlampPosition` |

## ABI

Bindings (group 0):
0. read storage posed vertices
1. read storage dummy `vec4` (unused allowed)
2. uniform 128B
3. read_write storage `array<vec4f>` partials + final

Uniform layout:
- `modelMatrix` mat4x4f @0 (affine local/model, exact f32)
- `upTarget` vec4f @64 (xyz unit up, w targetFootHeight)
- `counts` vec4u @80 (vertexCount, vertexCapacity, headlampIndex, groupCount)
- `options` vec4u @96 (x grounded 0|1, rest 0)
- `settings` vec4f @112 (x normalOffset 0.07 f32, rest 0)

`groupCount = ceil(vertexCount/64)`, max vertices 131072.
Entrypoints: `characterSupportPartial` then `characterSupportFinalize`, workgroup 64.

Output prefix: `groupCount` partial vec4 `(minHeight, status, 0, 0)`; then six vec4:
final model columns (4), transformed headlamp `(xyz,0)`, details `(minHeight, delta, 0, status)`.
Suffix beyond that length is host-owned and must remain untouched.

## Behavior

Partial: 64 vertices/group, workgroup shared min/status; out-of-range lanes neutral
and never dereference. Finalize (one group) reduces all partials in stride 64,
applies CPU up-only `delta = max(target - min, 0)` only when grounded, then
`lamp = (pose[head].pos + offset * normal)` transformed by the FINAL model.
Invalid finite/overflow/bounds data yields details status 1 and zeroed model/lamp
(not a silent skip or plausible leftover). Packer owns revision/counts/head index/
grounded and rejects non-unit up, non-affine or non-f32 local model.
Unit-up validation allows2e-6 squared-length rounding tolerance, without changing
the supplied up. Finite detection uses IEEE exponent bits. Final lamp transform
checks an absolute row-sum bound before multiplication (F32_MAX/64 headroom),
not just the post-result finite flag. Every posed normal and padding lane is also
validated, not just the one headlamp normal. Short output/invalid dispatch remains
an admission failure; do not assume a status word was written when no room exists.

## Validation

```text
node --test tests/character-gpu-support-packet.test.mjs
```

Host tests cover ABI text, ownership/refusals, and independent CPU expected formulas
(rotated up, nonzero translation, grounded / no-snap / airborne, non-finite fail-closed,
tail capacity). No runtime/FPS claims.

## Actual GPU Acceptance

Cursor0cb80d5e completed229.907s/exit0/four allowed paths/no violations. Initial
WGSL failed actual compilation because `target` was reserved. Coordinator fixed
that locally (no paid retry), relaxed overly strict unit-up rounding, moved the
test-only CPU helper OUT of production packet code, and added full-pose poison
and overflow guards. A lamp-overflow witness was incorrectly accepted by only
post-result finite checking; the pre-multiply row bound now reports status1.

Actual wgpu24/VulkanRTX3060Ti/NVIDIA617.14, corrected tracked shader:
-30 small cases PASS: counts1/63/64/65/129, grounded/up-only/no-snap/airborne,
  rotated translated model and both(.0,.6,.8) and rounded arbitrary planetary
  up(.57735,.57735,.57735). Max abs2.384185791015625e-7.
-3 full prepared authored poses PASS:65,691 vertices,1027 partial groups,
  idle.37/run.2/jump.37. Fixed rest-selected headlamp vertex, NOT maximum vertex
  reselected per animation. All4132 output floats exact vs independent CPU oracle.
-4 invalid cases PASS: NaN position, NaN normal, projected-height overflow and
  lamp transform overflow report failure with zero model/lamp; suffix untouched.
-3 negative controls correctly FAIL: wrong final lamp, missing final pass
  (unwritten NaN output), and reversed passes (failed/zero final result).

The probe now executes optional sequential entry points in separate passes in
ONE encoder/submission using SAME buffers; CPU does not prefill partial scratch.
All outputs initially NaN-poisoned,16 suffix guard words remain unchanged.
tools/character-support-fixture.mjs independently computes expected values from
CPU posed input and original index.js formulas, not the worker helper. It also
cross-checks independent uniform bytes against the immutable owned packer.
Full prepared pose input is CPU-produced here: this does NOT prove the complete
skin->support GPU chain, gameplay coordinates, RHI reuse or FPS.

Reproduce with fresh evidence paths (CLI refuses overwrite):
```powershell
node tools/character-support-fixture.mjs .air-agents/fresh-support.json small
native/target/debug/character-skinning-probe.exe shaders/compute/character-support.wgsl .air-agents/fresh-support.json
```
Modes additionally arbitrary-up, invalid, authored-idle/running/jumping,
negative, missing-final, reversed. Tolerances abs1e-5/relative1e-6.
See docs/character-gpu-pose-consumers-2026-10-10.md for reviewed host seams.
Final checks: full1021 Node tests PASS/3 explicit GPU skips, production build
PASS, probe Cargo rebuild and rustfmtcheck PASS. No runtime game/FPS acceptance.

## Open (coordinator)

- Complete GPU skin->support chain and admission/reuse/abort/loss validation.
- RHI lifetime, browser/native dispatch, gameplay consumer wiring, M4/FPS gates.
