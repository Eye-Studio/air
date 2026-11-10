# Rocket Imagery Interest Cache Release

Runtime: `261b0b2b1bd66e9b8accca8153c28ecf8148060b`.
Deployment `42906564402` completed successfully. Independent trusted HTTPS
verification confirms the exact clean revision, both entry pages, five bundles
and four UI assets on airengine.tech and LAN 192.168.2.80:4173.
Receipts: `docs/evidence/rocket-world-cache-release-20261111/`.
LAN received validated CI files, not a relabelled dirty local build. No tab or
server restart occurred; prior immutable bundles remain available.

`engine/world.js::createSurfaceViewDetailSampler` previously included exact
camera basis lengths in its cache identity. Rotation roundoff defeated the
100 ms IO-interest cache. Lengths now have a relative 1e-12 comparison;
meaningful 1e-8 scale changes, projection/body/query changes, jumps, turns and
expiry still refresh. Renderer rays, collision and terrain data are unchanged.
New tests cover slow rotation with ULP jitter and immediate scale invalidation.
Full selected suite: 3583 tests, 3572 pass, 11 skip, zero fail, 64.291 s.
No shader/native change or new GPU execution is claimed.

Research raw before/after receipts on branch codex/packed-light-shadow-release
record identical real v3 terrain inputs, 20 warmup plus 60 measured frames per
case. Stationary CPU view/planning cost is approximately 0.02 ms. Slow-turn
cache queries drop from 56/80 to 14/80; median timed cost drops from 0.2840 to
0.0235 ms on this host. These tests exclude transfer/decode/upload and the
full rendered frame. This is not a resolution of the user's 3 FPS report.

Browser control is unavailable under URL policy; existing tabs were untouched.
Whole-frame Rocket performance, rigid/output/optics and streaming costs remain
open. Do not repeat deployment or Telegram network tests for this release.
