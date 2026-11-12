# OFF Post Tile Stage Qualification

`tools/post-tile-stages-gpu.mjs` compares the original shared tile module with
`splitPostTileStages` modules. No renderer, default, binding or shader factory is
changed. Both roles use the same explicit production-compatible layout, uniform
buffer and deterministic rgba16float focus texture. Each role owns separate
primary/secondary max and neighbor outputs.

## Evidence

One owned Dawn D3D12 child PID29040 completed exit0 in729.5725ms, deadline not
expired. Evidence: `.air-agents/post-tile-stages-gpu-20261112/` (owner, logs,
probe report, shader sources, diagnostics, input and raw output binaries).
Adapter: NVIDIA GeForce RTX3060Ti, D3D12 driver32.0.16.2114.

Six view rectangles: full512x320, stereo left[0,0,255,320], right[255,0,512,320],
inset[3,5,509,317], one-pixel[18,17,19,18], empty[0,0,0,0]. Stereo boundary255
straddles a16-pixel tile. All24 complete5120-byte outputs match exactly, including
all four binary16 channels. All four full-view outputs have nonzero witnesses;
left/right neighbor outputs differ. No GPU errors;59 owned resources destroyed.

API pipeline preparation wall times (original/split): max20.471/16.740ms,
neighbor19.830/22.048ms. Split module preparation adds1.970/2.357ms respectively.
Single fixed-order process, caches uncontrolled: NOT cold-start evidence, an FPS
measurement, a compile-speed acceptance gate, or explanation of earlier5.7s
startup. The report's role-level WGSL hash identifies the common factory output;
actual split shader bytes are saved separately per entry point.

## Reproduction And Limits

```text
node --test tests/post-tile-stages-gpu.test.mjs
node tools/post-tile-stages-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js NEW_OUTPUT_DIRECTORY
```

Three focused tests pass: exact reachable source bodies, byte comparator negative
controls, explicit layout/view/deadline contracts. GPU fixture covers finite
synthetic velocities, competing directions and depths up to1e6m; it does not
validate full post output, temporal history, all nonfinite inputs, browser/native
runtime integration, other backends, or simultaneous eye resource lifetimes.
Candidate remains OFF. No application activation.

Coordinator promoted exact source/output/input16F/report/owner artifacts to
docs/evidence/post-tile-stages-gpu-20261112. Independent offline test reads all48
raw outputs and verifies24equalities, full-view nonzero and stereo distinction.
Tests pass. Source pruning alone has no measured net startup win, so it is not
enabled in the production RHI. No repeat GPU job or deployment follows.
