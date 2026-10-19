# Continuous Emitter Numerical Foundation

## Scope And Remaining Visible Defect

The active `characterLineLightVisibilityAnalytic` STILL averages five BVH ray
queries. It does not approximate the astronaut with a capsule when the posed
BVH is uploaded, but five discrete emitter positions produce separated lobes.
This milestone does NOT fix that visible defect or enable the costly dormant
whole-line traversal. See docs/continuous-line-shadow-audit-2026-10-12.md for
the real required interval union, finite-area/cosine and performance gates.

## Implementation

`shaders/webgpu/ray-character.js` owns the browser/native shared helpers:

- `characterEmitterWeight` previously subtracted two rounded atan values.
  Distant emitters could have positive physical weight but return exact zero.
  Normalize coordinates before products, then compute the angle between endpoint
  directions with numerator L*(t1-t0)*d and denominator d*d+x(t0)*x(t1).
- `characterEmitterAngle` evaluates this nonnegative-y atan2 without relying on
  driver transcendental accuracy: quadrant reduction, half-angle z<=sqrt(2)-1,
  alternating series through z^17. Analytic truncation bound is <5.62e-9 before
  f32 rounding, NOT an end-to-end float error guarantee.
- `characterEmitterWeightFraction` preserves valid positive weights below1e-20
  instead of treating them as an epsilon-sized source. Invalid/unrepresentable
  weights return unresolved -1, not silently clear. Four-radian ordered bounds
  reject NaN/Inf without a tight pi cutoff on rounded interval sums.
- Fast traversal now distinguishes capacity -1 from numerical failure -2.
  The full wrapper propagates the latter before subdivision/midpoint fallback.
  Subdivision for actual capacity overflow remains unchanged and not strict-exact.

Independent review found the initial comment's overly tight truncation bound and
numeric/capacity ambiguity; both were fixed. No unrelated ray/triangle/BVH query,
capsule, material, lamp power, sample location or active visibility policy changed.

## Reproducible Evidence

`tools/character-emitter-weight-fixture.mjs` extracts actual factory functions
using the shared comment-aware WGSL scanner, without native tool dependencies.
The independent f64 Simpson oracle integrates L*d/(d*d+(x0+L*t)^2) over f32-rounded
inputs. It covers192 geometry/interval cases plus9 invalid normalization cases.
Inputs range over scales1e-6..1e15 and coordinates up to~1e30; narrow zero crossings
are explicitly outside this corpus. CPU1024-vs8192 subdivision convergence is
checked. Tiny weights are compared through dimensionless ratios so absolute
tolerances cannot conceal a zero result.

```text
node tools/character-emitter-weight-fixture.mjs . <fresh.json>
node tools/character-emitter-weight-fixture.mjs . <legacy.json> --legacy-negative
node tools/character-emitter-weight-fixture.mjs . <floor.json> --legacy-fraction-negative
node tools/character-emitter-weight-fixture.mjs . <flow.json> --failure-flow
node tools/character-emitter-weight-fixture.mjs . <bad-flow.json> --failure-flow-negative
node --test tests/character-emitter-weight-fixture.test.mjs
```

Actual generic GPU host `.air-agents/release-target/debug/glass-continuation-probe.exe`,
SHA256 B3998EE205A10304373D79E9726972A3C6BC129827E1F297432437949C5BEB8E,
selects Vulkan/DX12 via `AIR_CONTINUATION_BACKEND`, never an implicit fallback.
Final r3 scalar shader SHA f1c7f8c5f6657f57ffa9d57c5bca7de9f14c8b5502e3bcfc4eeead356456d1f9:
201 cases PASS on each API, RTX3060Ti. Existing probe tolerances unchanged.

Artifacts under `.air-agents/`:
- `emitter-weight-{positive-20261019-r3.json,vulkan-20261019-r3.log,dx12-20261019-r3.log}`.
- r2 legacy controls FAIL numerically: Vulkan old subtraction case12 loses the
  whole weight; DX12 old subtraction fails earlier at case0. Fraction-only old
  floor fails case21 on BOTH APIs: visibility1 vs required0, absolute error1.
- `emitter-weight-flow-{positive,negative}-20261019-r4.json` and four matching
  backend logs: actual wrapper + synthetic query outcomes,4 cases PASS each API;
  omitting only numeric guards FAILS parent-numeric case0 (clear1 vs unresolved-1).
  This verifies control flow, NOT geometry traversal. Initial r3 flow CLI controls
  accidentally emitted the same shader and were rejected before GPU use; CLI
  routing/exclusive-write tests now cover every flag and require distinct hashes.

The first builtin-atan2 candidate passed Vulkan but failed DX12 at unchanged
6e-6 ratio tolerance; it was replaced, not accepted by widening that tolerance.
Final seven fixture tests pass. Existing23 line-policy tests pass. Primary full
monolithic WGSL passes Naga (two entrypoints); assembly and web builds pass.
All six current generated shared terminal kernels retain their pre-edit hashes:
the changed dormant helper does not activate extra ordinary transport work.

## Clean Checkpoint

Branch `codex/continuous-emitter-weight` starts from f20f8d0b. Only emitter helper/
normalization edits were backported, NOT primary's unrelated traceCharacter bounds.
Fixture helpers are byte-identical to the GPU-tested source. Historical reflection
projection hashes remain unchanged: the test undoes eight exact intentional edits
with a fixed tested-helper hash and rejects a different visibility correction.
Full clean Node:1100tests/1099PASS/0FAIL/1existing optionalGPUskip,8.10s.
Clean web build passes. Independent scoped review closed with no findings.

No M4/Metal, full posed-BVH geometric correctness, ordinary frame-time gain,
actual line-shadow image or public game acceptance follows from these results.
Primary's two separate native shader projection failures remain open. The next
shadow work is a faster real interval producer with union across occluders;
do not enable the previously rejected expensive full-mesh traversal by default.
