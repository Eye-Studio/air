# Rocket Main Atmosphere Witness (2026-11-19)

Independent CURRENT-main regression witness for Rocket `pro-atmosphere`,
separate from any failed shader candidate. Tools-only; no runtime source patch,
no commit/merge, no browser tab/server/security/profiler/deploy.

## Verdict

**Prepare + input-contract smoke remain runnable on main.** Isolated pad
texture-pin GPU is still **fail-closed** (pins absent; synthetic refused).
**Distinct alternative prepared:** donor full-Rocket harness with absolute
CURRENT-main `sourceRoot` via `tools/rocket-main-rhi-timing.mjs` (prefer
in-frame `pro-atmosphere` timestamps over texture dumps). **GPU not launched**
here: historical readiness ~456s vs owner **480s** deadline, main missing
`tiles-60s` + `copernicus-dem-30m`, and no coordinator point origin. Historical
**348.454912 ms** is not a current capture. Browser **3FPS** remains **OPEN**.

## Artifacts / CLI

| File | Role |
| --- | --- |
| `tools/rocket-main-atmosphere-inputs.mjs` | Fail-closed pin loader/contract |
| `tools/rocket-main-atmosphere-witness.mjs` | Prepare / inputs / smoke / opt-in GPU |
| `tools/rocket-main-rhi-timing.mjs` | Donor harness + abs main sourceRoot prepare |

```text
node tools/rocket-main-atmosphere-inputs.mjs smoke
node tools/rocket-main-atmosphere-witness.mjs prepare .air-agents/rocket-main-atmosphere-witness-prepare
node tools/rocket-main-rhi-timing.mjs prepare
node tools/rocket-main-rhi-timing.mjs command
```

Validated prepare command (not executed; GPU refused):

```text
NODE_OPTIONS=--use-system-ca node "C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/tools/rocket-rhi-frame-gpu.mjs" "C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/dawn-node-062/node_modules/webgpu/index.js" "C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/rocket-main-fps-audit/.air-agents/worktrees/rocket-main-production-rhi-timer-smoke-20261119-1133127b/.air-agents/rocket-main-rhi-timing-gpu" "C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/.air-agents/rocket-main-fps-audit/.air-agents/worktrees/rocket-main-production-rhi-timer-smoke-20261119-1133127b" https://localhost:4196
```

Argv contract (donor harness): `<dawn> <out> <sourceRoot> <https-point-origin>`;
`sourceRoot` must be absolute CURRENT-main product root (never donor `gl`).

## Source resolution (verified prepare)

| Channel | Resolves from |
| --- | --- |
| Harness / fixture builders | Donor `gl/tools/rocket-rhi-frame-gpu.mjs` (+ relative helpers) |
| Renderer / WGSL / assets | Absolute main `sourceRoot` via `loadHeadlessRhiHost` + file fetch |
| Scene point bytes | Coordinator HTTPS origin (`https://localhost:4196`); not started here |
| GPU timing capability (source) | Main `rhi/webgpu.js` + device-session `timestamp-query` / `gpuPassPerf` gates |

Main≠donor on `rhi/webgpu.js`, `rhi/webgpu-pro-pipelines.js`,
`rhi/webgpu-device-session.js`, `shaders/webgpu/ray-pass-manifest.js`,
`env/browser/app.js`. Receipt:
`.air-agents/rocket-main-rhi-timing-prepare/prepare.json`.

## Pin contract (isolated witness only)

Required under pin root: `manifest.json` (`kind=rocket-main-atmosphere-pad-inputs`,
`schema=1`, `synthetic:false`, `workload=real-pad-atmosphere`, Sun0/ground
512×320, bindings `[0,1,2,3,5,9]`), `uniform.bin` (496 B), `hit.bin`
(rgba32float), `normal.bin`/`material.bin`/`emission.bin`/`base.bin`
(rgba16float). Absence → fail closed. Prefer full-RHI timing path above when
pins are incomplete.

## Evidence levels

| Level | Status |
| --- | --- |
| Source / contract | **PASS** — pin smoke + RHI-timing prepare; main/donor split verified |
| Compile / GPU pass | **BLOCKED** — pins absent; full-RHI GPU refused (timeout/deps/origin) |
| Full Rocket RHI / ABBAAB | **PREPARED, not run** — donor harness + abs main sourceRoot command ready |
| Visual / HDR parity | Not claimed |
| Measured full-frame / browser FPS / 3FPS | Not claimed; OPEN |

## Limits / unresolved gates

1. Coordinator must supply live HTTPS4196 + main terrain mounts before GPU.
2. Owner deadline 480s historically kills during Direct/Specular prep (~456s ready).
3. Do not equate isolated pin medians with historical 348 ms or browser FPS.
4. No browser/runtime/FPS acceptance from this witness.
