# Glass Host Fatal Frame Stop

Host-only browser scheduling for scene `glass-liquid` when the build includes
`env/browser/glass-liquid.mjs` with the fatal RAF gate. Capability is defined by
that host source and a successful web release build with required inputs; this
document does not assert public deploy status. Not solver, queue-rule, spill,
optics, or FPS work. Native Vulkan/Metal and MetalFX are out of scope.

## Source of truth

- Browser host loop: `env/browser/glass-liquid.mjs` (`frame`, `simulate`, device
  `uncapturederror` / `lost`, KeyR reload, quality select).
- Lifetime / exactly-once teardown: `env/browser/glass-liquid-lifetime.mjs`
  (`trackPending`, `stop`, menu `air:return-to-menu`, `pagehide`).
- Behavioral CPU harness: `tests/glass-host-startup.test.mjs`.

## Method

Production Glass previously kept `requestAnimationFrame(frame)` after a fatal
simulation/render/device error, so RAF recurred forever while sim/draw stayed
gated off. The host with this gate:

1. Treats `fatal` as a terminal presentation state for the animation loop.
2. Publishes the fatal status text once (early return when already fatal, or
   end-of-frame `show(fatal || …)` when fatal is set synchronously in-frame).
3. Schedules the next RAF only when `!fatal` after that publish.
4. Does **not** call `life.stop()` on fatal, so KeyR reload, quality settings,
   and menu/page listeners remain live until an explicit lifecycle stop.

Sync failures (draw throw, simulate throw before await) set `fatal` before the
frame arms another RAF. Async failures (draw/simulate rejection, device lost,
uncapturederror) arm at most one follow-up frame that publishes the final
status and then stops. Outstanding tracked draws still drain through the
existing lifetime pending chain on menu/page exit.

Device-loss and uncaptured-error paths stop further RAF and publish status.
There is **no** claim that any rendered last frame, canvas pixels, or spill /
puddle state survives or remains meaningful after real GPU device loss.

## Invariants

- Fatal stops future RAF; it does not dispose GPU owners by itself.
- Menu/page stop still performs exactly-once pending drain and disposal.
- Pause only freezes simulation cadence; it does not block fatal stop or menu
  recovery teardown.
- No resubmit loop, debug spin, or swallowed diagnostic: the fatal message is
  shown and left on the status node until reload or menu exit.
- Spill / puddle behavior and frame-rate claims are out of scope.

## Verification

```text
node --test tests/glass-host-startup.test.mjs
```

Harness transforms host ESM named imports to CJS without esbuild. Covers
sync/async draw and simulate fatals, device lost while paused plus menu drain,
uncapturederror after healthy frames, paused healthy scheduling, and preserved
R reset without device destroy. Node CPU only; not browser/GPU/image or FPS
acceptance.

### Release inputs (this worktree, 2026-11-21)

Reusable donor targets verified present (read-only; not written or re-linked):

| Input | Path | Check |
| --- | --- | --- |
| ETOPO tiles-60s | `C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/assets/world/terrain/global/tiles-60s` | exists; `manifest.json` `status=complete`, format AIRTile1-f32-geographic |
| BMNG tiles | `…/imagery/nasa-bmng-august/tiles` | exists; `manifest.json` `status=complete`, zoom 7 |
| BMNG tiles-lod | `…/imagery/nasa-bmng-august/tiles-lod` | exists; `manifest.json` `status=complete`, minZoom 1 maxZoom 7 |
| Locked node_modules | `D:/Air-QA-20261120/node_modules` | exists (esbuild 0.25.12 among locked deps); worktree lockfile matches Air-QA lock root deps |
| Donor pkg | `C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl/pkg` | `physics_wasm.js` + `physics_wasm_bg.wasm` present |

Worker-local admitted links under this worktree were **not** created: shell
execution was denied, so no junctions for
`assets/world/terrain/global/tiles-60s`,
`assets/world/imagery/nasa-bmng-august/tiles`,
`assets/world/imagery/nasa-bmng-august/tiles-lod`, or `node_modules`, and no
worker-local `pkg` copies. Per policy: no download/install; stop when links or
shell are denied.

`npm run build` **not run**. No GPU, no browser visual, no deploy.

## Limits

- No live WebGPU device-loss or validation witness in this worktree run.
- Native host parity for the same fatal RAF policy is unverified here.
- Spill overflow / puddle behavior is explicitly unchanged and untested by these
  cases; no last-frame claim after device loss or spill.
- Web release compile remains an open gate until worker-local admitted links and
  one normal `npm run build` succeed.
