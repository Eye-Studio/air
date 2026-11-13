# Visibility Scaling Audit

Read-only coordinator and independent Codex worker inspection. This is a source
audit, not a new renderer, GPU benchmark or production acceptance.

## Existing Mechanisms

`engine/render/forest-grass-instances.mjs` already provides deterministic 8 m
tiles, instancing, distance density reduction over 12-32 m, bounded residency
and build work, and coarse view-cone rejection. Do not describe this as absent
LOD or replace it with globally increased grass geometry.

## Concrete Gaps In The Inspected Path

- `engine/game/forest-scene.mjs` creates a combined tree mesh. Per-tree index
  ranges exist, but `env/browser/forest-world.mjs` uploads the combined handle;
  there is no independently selected tree cluster hierarchy in this path.
- `engine/render/static-world-layer.mjs` returns every supplied mesh from
  `createForView`. Its 1-16 handle contract is not a hierarchical visibility or
  projected-error LOD system.
- `rhi/rigid-pro-pass.mjs` submits full rigid index counts, whereas
  `rhi/forest-grass-pass.mjs` has an instanced path. A dense city needs reusable
  geometry/instance submission rather than one additional handle per prop.

These are scoped findings, not claims that every other engine path lacks LOD.

## Required Direction

Prepare cluster bounds, simplifications and geometric error in the asset
pipeline. Select by projected error and visibility per view in the graphics
engine, independently of game scene names. Keep world anchors in F64 and convert
to local coordinates only after subtraction. Repeated objects should share
geometry. Distant aggregate/proxy representation must preserve silhouettes,
lighting and shadow policy with explicit transition tests. Backend-specific
submission must consume the same prepared data; WebGPU must not require native
mesh-shader support. No library integration or visual acceptance is claimed.

## Separate Immediate Performance Problem

Geometry LOD does not remove repeated scalar relief queries inside atmospheric
solar transport. The current exact solar history also resets with an advancing
game Sun; see `solar-game-clock-admission-2026-11-14.md`. Do not substitute a
stationary-cache result for ordinary Rocket/Earth performance.

The prior full-body aerial-volume candidate remains rejected under its original
all-state gates. Completion-phase and actual-frame heartbeat diagnostics already
completed on November13; a mistakenly repeated November14 process was stopped
and its partial output is not evidence. Long tails are in queue waits with
delayed host timers, not explicit event-loop yield; causality remains open. See
`aerial-completion-phases-2026-11-13.md` and
`queue-responsiveness-control-2026-11-13.md`. Do not repeat equivalent captures
or relax the original safety gates.
