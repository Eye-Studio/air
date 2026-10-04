# Sparse liquid runtime and glass optics

## Implementation

`rhi/liquid-sparse-surface-gpu.mjs` owns sparse topology and geometric
publication. `rhi/glass-liquid-runtime.mjs` submits fluid root state before
reconstruction, using the same live particle and vessel buffers. No particle
readback is used for rendering. Configuration and nested usage masks are
captured before asynchronous pipeline construction.

`engine/game/glass-sparse-feedback.mjs` decodes the compact 132-byte v3
feedback packet against authoritative producer parameters. This validates
header, pose, counters and sticky status, not every directory entry or node.
Dense feedback retains its separate 112-byte ABI.

`shaders/webgpu/ray-liquid-sparse.js` routes signed intersections and interface
classification into the common glass optical body. The standalone reader
validates its directory; guarded production reads require a matching healthy
producer status at binding2. Never attach that guard to arbitrary buffers.
`rhi/glass-liquid-view.mjs` binds that status only for sparse-geometric mode.
`env/browser/glass-liquid.mjs` opts in through `glassSurface=sparse`;
the ordinary menu/default remains density. This source option has not been
published to the public stand.

Submitted uniforms and owners require a successful queue fence before
destruction. Failed initialization cleanup exposes `error.retireResources()`;
the host adopts it before retiring its device. Rejected fences retain ownership
for retry. Scope cleanup must not replace the originating exception.

## Actual browser evidence, 2026-10-04

Run the existing application browser tab at
`http://127.0.0.1:4176/tests/glass-sparse-runtime-gpu.html?optics=1`, with the
repository static server. This loopback secure context is not LAN HTTPS proof.
The harness raises the authored vessel, turns it 90 degrees and advances
199 frames to committed simulation time4.975000259s. On NVIDIA Ampere,
the final optical run published1062tiles/774198nodes, without console/GPU
errors. Exact view shader SHA256:
`074010187da1656d8e0b6d4c72e8e836eb145038dae68a1cfc31549ec5fd71f3`.
Evidence: `.air-agents/glass-sparse-optics-20261004.{json,png}`.
Final rerun after ownership fixes also completes199frames/errors[]:
964tiles/702756nodes, GPUview14.615ms, update/queue/feedback23.2ms.
The inspected image still lacks a convincing puddle. Preserve this distinct
run as `.air-agents/glass-sparse-optics-final-20261004.{json,png}`; do not
overwrite the original performance witness or claim quality improved.

The automatic `passed` label covers execution and committed time only.
The inspected image does NOT establish a convincing persistent puddle.
GPU timestamp view cost grows from3.015ms at8tiles to15.991ms at1062tiles,
even at96x96. Update/queue/feedback is about21ms at the final checkpoint,
not a GPU-only duration or gameplay FPS measurement. Numerical particle
trajectories differ between repeated real GPU runs; do not imply bitwise
deterministic full-fluid results.

## Open acceptance gates

Reviewed ownership regressions and full1364tests pass38.872s; npm build passes.
Actual16-case/29-ray GPU regression of the composed reader also passes with
no errors; shader414e0decfda8819665981a1e46a9b7bcd1994c43ecc996dd5f783f67bbd33e8c.
This retains numerical coverage, not visual acceptance.

- Preserve visible liquid volume, films and drops: the previous actual-spill
  volume upper bound already rejects mass conservation; see
  `docs/liquid-sparse-volume.md`. More allocated nodes do not fix this.
- Replace per-ray tile-directory scanning with validated spatial acceleration
  while retaining signed roots, malformed-input and exhaustion contracts.
- Verify a visible persistent puddle, intermediate pour images, optical
  continuity, ordinary scene controls and matched frame-time budgets.
- Native runtime integration and public playable release remain open.
  Unit tests and shader assembly cannot establish these gates.
