# Agent Handoff

## Current Worktree

Use C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl,
branch codex/rocket-world-release-20261025. Primary dev/gl is dirty and preserved.
Previous goal turn is PROGRESS. Full goal remains ACTIVE and incomplete:
docs/platform-parity-goal.md, including native/browser parity, water/world,
geography, XR, performance and rocket mission. Never shrink it to a checkpoint.

## Latest Public Result

Current accepted candidate: docs/specular-compact-2026-10-25.md.
Explicit water-free Specular scratch1024->384B, same five stages and shading;
default/water graphs unchanged. Full1300tests1299PASS1SKIP, actual Naga,
numeric GPU42pixels/max error0/five omission controls rejected.
Same-host seeded Lab A/B/A GPU15.93->11.53->15.86ms,
Specular8.06->3.74->8.06ms; Direct still~5.83ms. Ordinary local full-ready
Lab movement/image/errors[]/Menu accepted. Publication pending.
Cursor bounded review completed/no edits; Codex Galileo test worker closed.
No live workers; owned4202 still live for release QA, stable4173 preserved.

Runtime7adf03d0: docs/character-vertex-streams-2026-10-25.md.
Four vertex streams replace CPU interleaving; same WGSL/topology/materials.
Authored static UVs upload once, dynamic overrides restore canonical UV.
25% less ordinary per-draw upload; no normal Float32 staging mirror.
Codex Huygens independent5tests, coordinator staticUV case; closed.
Full1287tests1286PASS1SKIP/build/source audit passed.
Node actual old/new pass + mocked memcpy0.518->0.092ms, exact attribute bits.
Fixed same-tab Lab A/B/A CPU encode3.90->2.70->3.90ms, all n120,
GPU15.86ms unchanged. Not total FPS or native/M4 acceptance.
Position/influence reuse experiment did not help and was not shipped.
CI40172014975 build/deploy SUCCESS; HTTPS revision/app3c2d2380ea/
character8e2f5a5163 confirmed. Public ordinary Lab all base passes READY,
W/Space animated image/errors[]/Menu accepted. Left public menu, no QA flags.
Owned4202 stopped/no listener; stable4173 preserved. No live workers.

## Next Unmet Gate

Target actual GPU costs: Direct5.83ms in the fixed Lab (Specular now3.74ms),
not more CPU preflight/cache micro-edits. Keep exact geometry/lighting and
use a fresh matched capture before assuming old timings remain representative.
CPU character update still~5ms, scalar skin kernel~2.2ms. GPU refit stays an
explicit persisted experimental option; CPU remains default.
Full native/water/world/XR and rocket stage/mission scope stays in the goal.
Native renderer remains monolithic; rocket stage art/mission is unfinished.

## Recent Contracts

- docs/character-shadow-settings-2026-10-25.md: persisted CPU/GPU, actual owner,
  next-entry application, actorless Rocket suppresses actor GPU work.
- docs/character-shadow-recovery-2026-10-25.md: setup/encode CPU recovery,
  abandon unsubmitted encoder/timer slot, no premature motion/history commit.
- docs/character-shadow-status-2026-10-25.md: first/250ms asynchronous scalar
  observation, max3 staging buffers, nonzero status/map failure selects CPU.
  Pending failures latch even when A/B control temporarily selected CPU.
  Not a GPU watchdog or native/M4 implementation.
- docs/direct-compact-scratch-2026-10-25.md: explicit water-free Direct16B
  scratch; water/default816B unchanged. Same five canonical stages.
- docs/split-lighting-stages-2026-10-25.md and
  docs/direct-solar-visibility-2026-10-25.md: solar readiness is mandatory.
  Glass/specular lighting depth12/4 and disjoint leaf.color writes.
- docs/rocket-menu-release-port-2026-10-25.md,
  docs/rocket-live-world-2026-10-25.md, docs/rocket-launch-contract.md.
- Other implementation/evidence routes: skills/feature-map.md.
  Older chronological handoffs remain in Git; do not reread them by default.

## Verification And Cost

Reuse browser3 existing tab1570324372. Do not accept core-only early FPS;
wait for complete base passes and fresh rolling120 samples. Stage diagnostics
need240 query pairs with both profiling flags; normal96 unchanged.
Docs-only pushes do not redeploy. Compare public text with Git blobs, not CRLF
working copies. Do not rerun Telegram diagnostics or repeat accepted releases.
Cursor bridge may be primary-root-bound; use this tree's tools/air-agents.mjs.
Last Cursor monitor job timed out300.598s/no changes/no retry; do not restart it.
Keep bounded delegation, no paid auto-retries, preserve~one-third Codex workers.
