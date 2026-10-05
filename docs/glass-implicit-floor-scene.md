# Ordinary glass scene: implicit floor integration

## Method And Entry Point

`rhi/glass-liquid-runtime.mjs` accepts opt-in `implicitBoundary:true`, mutually
exclusive with mixedBoundary/other capillary models. Shared authored glass
quadrature631samples feeds the existing posed boundary force/reaction/root.
`rhi/glass-fixed-boundary-runtime.mjs` initializes mapped STORAGE|COPY_SRC
buffers once (no COPY_DST, no queue writes), exposes fixed real count/bodyCount,
and retains buffers through completion fences and retryable failed disposal.
No floor union, GPU count snapshot, CSR allocation or separate producer submit.

Initial collision floor must match scene floor before fluid allocation. Every
frame checks the same horizontal floor and one validated motion packet before
staging/encoding. This restriction matches the staggered Jolt host; it is not
a physical requirement of all future implicit-floor frames.

Browser Glass scene: `?glassRigid=1&glassBoundary=1&glassFloor=implicit`.
The new floor button switches explicit/implicit experiments. Default remains
explicit (only when boundary is enabled). Turning off rigid/boundary removes
glassFloor. Implicit source set omits neighbors/counts and loads shared force
template. Existing two reaction snapshots/merge plus boundary fence gate Jolt
commit; reaction is applied once. Host query helpers use named exports, not
a global testing hook. Source4176 is not the public deployment.

## Actual Evidence (2026-10-05)

- `/tests/glass-coupled-pour-gpu.html?implicit=1`:5seconds/600steps, real Jolt
  lift then90degree tilt,483particles/0.247296kg retained,0below-floor. At5s,
  467touch floor; force/contact reactions accepted, no GPU/browser console errors.
  17.8795s wall, simulation ratio0.27965. Field grew to1008267nodes.
- Same page `?implicit=1&duration=10`: rejected at step587/4.891667s on another
  run. Root0/energy healthy, surface1; all483particles retained,0below-floor,
  459touch floor. Ratio0.29271 before rejection. This disproves reliable full
  long-pour acceptance; atomic/solver trajectories need not match the first run.
- Ordinary Glass URL above rendered at256x144; existing IAB2/tab14 reused.
  Observed61-65GPU-completed renders/s, update+queue+feedback13.9-17.4ms;
  t33.34s/dropped31.69s/backlog0 after pause. This is not realtime physics or
  final-resolution performance. Screenshot shows faint/no convincing water
  volume; do not claim the optical puddle or surface-tension appearance delivered.
  No GPU errors; two unrelated known FBX import warnings remain.
- `npm test`:1714pass/0fail/42.194s, focused runtime/host62pass, web build pass.
  Build app.e747a36a55.js/character.bd638944df.js is dirty local, not public.
  Independent Codex review found COPY_DST writable quadrature; mapped immutable
  initialization fixed and regressed. Re-review no actionable scoped findings.
  Cursor5d07427d completed171.411s/two allowed paths/no violations.

Local evidence under `.air-agents/`:glass-implicit-pour-5s-20261005.json,
glass-implicit-pour-10s-20261005.json,glass-implicit-ordinary-20261005.json/.png,
glass-implicit-full-tests-20261005.log. The first5s success is not a long-pour,
visual volume, puddle, wetting, native or FPS acceptance gate.

## Next Delivery Work

Global floor reserve failure removed from this opt-in runtime. Remaining
expensive all-real force scans and dense bounding-box surface growth still
block delivery. Use spatially indexed real dependencies with padded4h closure,
and a verified sparse/mass-aware optical surface for extended spills, not
capacity doubling, particle deletion, coarser geometry or skipped physics.
Prove real visible liquid/puddle volume and stable near-realtime simulation
before enabling by default or deploying. Original full parity/water/geo/audio
goal remains open; no public deploy or Telegram diagnostic for this checkpoint.
