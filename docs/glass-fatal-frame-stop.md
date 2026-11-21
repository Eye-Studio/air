# Glass Host Fatal Frame Stop

Host-only browser scheduling candidate for a **new build** of scene
`glass-liquid`. Not a claim that the public live site already ships this loop,
and not solver, queue-rule, spill, optics, or FPS work. Native Vulkan/Metal and
MetalFX are out of scope.

## Source of truth

- Browser host loop: `env/browser/glass-liquid.mjs` (`frame`, `simulate`, device
  `uncapturederror` / `lost`, KeyR reload, quality select).
- Lifetime / exactly-once teardown: `env/browser/glass-liquid-lifetime.mjs`
  (`trackPending`, `stop`, menu `air:return-to-menu`, `pagehide`).
- Behavioral CPU harness: `tests/glass-host-startup.test.mjs`.

## Method

Production Glass previously kept `requestAnimationFrame(frame)` after a fatal
simulation/render/device error, so RAF recurred forever while sim/draw stayed
gated off. The candidate host now:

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

Device-loss and uncaptured-error paths stop further RAF and publish status;
they do **not** assert that the canvas or any prior presented pixels survive a
real GPU device loss.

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

## Limits

- No live WebGPU device-loss or validation witness in this worktree run.
- Native host parity for the same fatal RAF policy is unverified here.
- Spill overflow / puddle behavior is explicitly unchanged and untested by these
  cases.
- Web release compile/build is a separate gate (locked install + verified
  terrain/imagery release assets on this tree); missing inputs block that gate.
