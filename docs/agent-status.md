# Agent Handoff

## Current Worktree

Use C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl,
branch codex/rocket-world-release-20261025. Primary dev/gl is dirty and preserved.
Previous goal turn is PROGRESS. Full goal remains ACTIVE and incomplete:
docs/platform-parity-goal.md, including native/browser parity, water/world,
geography, XR, performance and rocket mission. Never shrink it to a checkpoint.

## Latest Public Result

Current candidate: docs/character-bvh-vector-slabs-2026-10-25.md.
Vector slab query, unchanged actual mesh/triangle predicate/rays; pinned scalar
GPU378rays and two omission controls passed. Full1303tests1302PASS1SKIP,
build/assembly/native cargo check passed (native runtime untested).
Same-host Lab A/B/A GPU11.53->10.94->11.53ms, Direct5.77->5.18->5.77ms.
Ordinary local CPU-default Lab W/Space/image/errors[] accepted. Publication pending.
Owned4202 running for QA; stable4173 preserved. Cursor review completed137.34s,
no edits; Codex Sartre independent fixture/tests completed/closed. No live workers.

Runtime61526f18: docs/specular-compact-2026-10-25.md.
Explicit water-free Specular scratch1024->384B, same five stages and shading;
default/water graphs unchanged. Full1300tests1299PASS1SKIP, actual Naga,
numeric GPU42pixels/max error0/five omission controls rejected.
Same-host seeded Lab A/B/A GPU15.93->11.53->15.86ms,
Specular8.06->3.74->8.06ms; Direct still~5.83ms. Ordinary local full-ready
Lab movement/image/errors[]/Menu accepted. CI40174325009 build/deploy SUCCESS;
HTTPS revision/app.e9f7d4b476 confirmed. Ordinary public full-enabled-base
Lab W/Space/reflections/image/errors[]/Menu accepted; left public menu.
Cargo offline check passed, not staged/native runtime acceptance.
Cursor bounded review completed/no edits; Codex Galileo test worker closed.
No live workers; owned4202 stopped/no listener, stable4173 preserved.

Previous runtime7adf03d0: docs/character-vertex-streams-2026-10-25.md.
Four streams/static UV once:25% less ordinary upload, fixed Lab CPU encode
3.90->2.70->3.90ms; GPU unchanged. Preserved in61526f18.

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
