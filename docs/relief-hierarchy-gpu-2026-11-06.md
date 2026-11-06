# GPU Height Hierarchy: Working Prototype, Cost Not Admitted

## Outcome

The immutable source hierarchy now has a tested binary export and an actual
retained-frame GPU consumer. This is QA preparation, not a production feature.
The prototype reduces measured dry Expand root iterations by 35.268%, but does
not meet the 5% whole-component cost gate. Neither candidate is activated or
deployed. No DX12 cost sweep or detail/budget reduction follows the failed gate.

Same RTX 3060 Ti executable, Earth217 788x559, original five-stage tile schedule:

| Experiment / arm | Median GPU ms | Nearest-rank p95 ms |
| --- | ---: | ---: |
| Table metadata: original before | 18.356672 | 18.929984 |
| Table metadata: candidate | 19.081072 | 19.726560 |
| Table metadata: original after | 18.271840 | 18.888864 |
| Arithmetic metadata: original before | 18.294720 | 18.701376 |
| Arithmetic metadata: candidate | 18.209216 | 18.457184 |
| Arithmetic metadata: original after | 18.332592 | 18.810688 |

The first implementation is 3.946..4.429% slower. The arithmetic implementation
gains only 0.467..0.673%; do not relax the gate or call this a solved FPS issue.
Each arm has 20 checked draws, 16 untimed reheats per draw and restored inputs
after reheating; first four draws excluded from statistics. All 120 unique
outputs retain native SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite values and the original browser difference of 460 halfwords,
maximum 0.087890625. Children still exit 1 under the strict browser comparison.
These intervals cover Specular, not full-frame/browser FPS. Browser Use absent.

## Source And Resource Ownership

`createHeightGridHierarchy().exportPacked()` returns fresh interleaved F32
min/max nodes and frozen leaf-to-root level descriptors. Offsets are floats,
not bytes. Exported arrays are caller-owned; mutation cannot affect source
queries or later exports. These are raw sample extrema, not rounded-field bounds.

`tools/relief-hierarchy-capture.mjs` requires the exact original capture SHA.
It snapshots the actual logical source generation and exports ONLY the actor
513x513 hierarchy with eight-sample leaves. Eight level descriptors plus nodes
occupy 45912 bytes. It appends those bytes AFTER the complete 20635844-byte
binding18 allocation, never inside existing padding. The 16-float source header,
all source samples and the entire old allocation are unchanged. Original logical
length is not relabeled as GPU allocation length. All later captured parts shift
by the inserted length; every original input/output part keeps its bytes.

The source contract pins tableOffset=5158961 floats, descriptor=2695220,
width/height=513 and eight levels. Index upload and shader constants are created
together from the admitted snapshot. No new binding, scratch buffer, writable
storage, workgroup or mutable generation owner is introduced. This capture-only
binding extension is NOT a production ABI/publication implementation; do not
append it to ordinary packets without an explicit versioned owner contract.

All three heavy modules use the same generated helper. Both local helper copies
try the hierarchy before their unchanged ordinary computation. Only exact v3
actor data is eligible; node interpolation support must lie wholly inside the
unit-weight core. Reject edge/blend/unsupported cases. Descend largest to smallest
nodes and use their stored maximum to seek positive-clearance outward domains.
The returned fallback derivative bound is GLOBAL, because the old local derivative
does not cover the larger domain. The reviewed negative-tag root handles tolerance
and conservative retry; budgets, normals, masks, patches and field formula stay.

The second implementation changes no threshold, level selection or root formula.
It derives exact power-of-two size and ceiling-divided grid dimensions in arithmetic
instead of three metadata loads per level, and rejects necessary non-outward cases
before scanning. It still reads the node base/maximum from the uploaded index.
The fixed eight-sample leaf contract is asserted. Both versions' counter images
are identical on this retained workload, not a universal compiler equivalence proof.

## Actual Consumption

Separate diagnostic color publication, two identical readbacks per implementation:

| Dry Expand counter | Total | Maximum per pixel |
| --- | ---: | ---: |
| Root loop iterations | 315122 | 537 |
| Hierarchy helper admissions | 64272 | 294 |
| Skip attempts | 62228 | 135 |
| Accepted steps larger than that candidate's fallback step | 48867 | 130 |

28853 pixels have nonzero counters. Baseline independent iteration count is
486813; reduction is 171691 (35.268%). This is not a proportional time prediction.
Enlargement compares with the candidate's global-bound fallback, not the old
local-bound program. Diagnostic timings do not enter the cost gate. Analyzer
checks extents, exact integers, budgets and count relationships; inactive stored
atmosphere distance is masked with the zero first-pair sentinel. Two 11-bit counts
per F32 storage field and RGBA16F outputs preserve these bounded integers exactly.

## Limits And Next Action

Numeric containment is still open: geometric reach, rounded coordinate support,
exact unit blend and a height ceiling for rounded interpolation need a portable
bound. Raw extrema plus a 0.25 m margin are not that certificate. Strict rounded
radial monotonicity is already disproved by a regression test. Parent coarse/fine,
v4 camera additive composition, seams and world-wide support are not accelerated.

Do not repeat node-size/clearance threshold sweeps or present reduced iterations
as success. Next identify remaining source-domain and Solar query cost, then
derive full composed-field support for parent as well as actor data. Avoid adding
an all-level query to every canonical sample without an amortized cost argument.
Original all-platform/performance/geography/water goal remains active.

## Reproduction And Evidence

```powershell
node tools/relief-hierarchy-capture.mjs SOURCE.airspc NEW.airspc
node tools/relief-hierarchy-capture.mjs SOURCE.airspc NEW.airspc --arithmetic
node tools/relief-hierarchy-capture.mjs SOURCE.airspc COUNTS.airspc --counts
node tools/relief-hierarchy-capture.mjs --analyze FILE.rgba16float 788 559
```

Original capture: `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Logical source: `70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d`.
Table candidate: `067d951752686ca9f3bb5e2cb191b63a06ada51e2d0cc7b648cc4049734202be`.
Arithmetic candidate: `b475db7c96c6ada2f839aade3eb6ab479764578b85747348e6888bca8e71714e`.
Table diagnostic: `a787075fc635b9a59109550fb5e27aed30f98de450189d169a388518c0fc0c85`.
Arithmetic diagnostic: `bf490bfae923d9385c9951809907f5b176bfca5dd6f9504f90ac07c57435634c`.
Both diagnostic output: `70a60bc57d0bdfb729e3e31fe24da01736bb73555ff527dae82f59bac1e3c485`.
Same replay EXE: `264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.

All five modules of each uninstrumented candidate pass actual Naga validation.
Independent Codex worker implemented packed export, reviewed integration and wrote
17 targeted tests total (3 export +14 capture/analyzer), all pass, zero skips here.
Broader six-suite regression (height hierarchy, packed export, captured hierarchy,
composed intervals, GPU-capture transform and prior local-skip regressions) passes
49/49 with zero skips. Captured-artifact cases explicitly skip on other hosts
unless `AIR_HIERARCHY_CAPTURE` / `AIR_EMPTY_DOMAIN_CAPTURE` supplies the fixture.
Tests distinguish raw bounds from F64 interpolation and world/GPU certificates.
No new Rust build, paid Cursor retry, driver, clock, security or counter setting
change. Existing user GPU-counter restoration remains pending, not confirmed.

Local logs `.relief-hierarchy[-arithmetic]-vulkan-{before,candidate,after}-20261106.log`
and diagnostic readbacks are local QA artifacts, not shipped assets. Exact image
identity does not close browser/native quality or performance acceptance.
