# Agent Handoff

## Current Worktree

Use C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl,
branch codex/rocket-world-release-20261025. Primary dev/gl is dirty and preserved.
Previous turn was PROGRESS, not completion. Full goal remains ACTIVE; acceptance
is docs/platform-parity-goal.md, including native parity, water/world, XR,
performance and rocket mission. Do not shrink scope to the shader checkpoint.

## Latest Result

Read docs/direct-compact-scratch-2026-10-25.md. Explicit primaryWater=false
now uses16B Direct scratch (color+visibility); default/water five shader sources
byte-identical to dea6816f. Same five stages/depth1/tile ABI/full shade functions;
host allocates graph stride, retains topology rejection. Full1248tests1247PASS
1SKIP/Naga/build PASS. Real GPU42pixels/168RGBA exact0, five omission controls
rejected, partial tiles/two frames/NaN-poisoned reuse. Fixed Lab A/B/A2 image
and complete120sample timestamps:18.55->15.53->18.55ms GPU; not overall FPS,
CPU~17-19ms remains. Ordinary full-ready Rocket image/no new errors accepted,
GPU16.12ms/Direct5.37ms/HUD~66FPS, app8649377fdb. Long cold compilation persists.
Cursor compact-direct-review-20261025-v1-862731a7 timed_out150.657s, no output/
changes/violations; no paid retry, coordinator checked, no independent-review PASS.
No public rollout or native rerun. Full goal still ACTIVE.

Prior checkpoints and source contracts are linked below; do not reread their
chronology by default. Earlier UI policy stop recovered, not a proven app crash.
Glass/specular retain canonical five stages and12/4 disjoint lighting lanes;
water Direct remains816B, all readiness waits for solar before composition.
Stage diagnostics use240 query pairs/slot only with both profiling flags,
normal96 unchanged. Never accept truncated timings or core-only early FPS.

## Next Unmet Gate

Compact Direct optimization now verified. Next: close the ordinary early-exit/
GPU-retirement responsiveness gate in docs/rocket-menu-release-port-2026-10-25.md
and perform a scoped release audit/promotion instead of indefinitely keeping
all stable rendering improvements on a branch. Fresh remote main723c1f56 still
has not advanced. Do not publish the whole rocket candidate as stable without
checking that documented startup/retirement gate. CPU character/BVH17-19ms and
specular~8ms dominate fixed Lab; world local compile~10s also remains too slow.
Native renderer remains monolithic and rocket stage art/mission is unfinished.

## Delegation And Ownership

No live workers or paid retries. MCP Cursor can be primary-root-bound; use this tree's
own tools/air-agents.mjs and inspect reported workspace/HEAD.

## References

Rocket menu/runtime: docs/rocket-menu-release-port-2026-10-25.md,
docs/rocket-live-world-2026-10-25.md, docs/rocket-launch-contract.md.
Compiler admission/water capability: docs/pro-compile-admission-and-water-2026-10-25.md.
Leaf ownership candidate: docs/leaf-lighting-dispatch-2026-10-25.md.
Canonical stage splits: docs/split-lighting-stages-2026-10-25.md,
docs/direct-solar-visibility-2026-10-25.md.
Broader implementations/evidence: skills/feature-map.md. Older handoffs remain
in Git history; durable feature documents are authoritative only after recheck.
