# Unique Interval Endpoint Evaluation

## Implementation

`engine/water/occupied-interval-source.mjs`, `occupiedIntervalEndpointHull`:
enumerate only bit-distinct operand pairs. A point interval formerly repeated
the same scalar multiply/divide two or four times. Bitwise equality, not float
equality, keeps opposite signed-zero endpoints distinct. Non-point intervals
retain the original four-corner order; point cases retain each pair's first
occurrence order. The unchanged admission and positive-divide gates run first.
Scalar kernels, outward expansion, invalid propagation and final min/max are
unchanged. This is shared arithmetic, not a water-only approximation.

Independent Cursor numerical review found no counterexample: after admission,
valid is nonzero and min(valid,1) is one. The selected pairs are precisely the
old Cartesian product with identical-bit duplicates removed. Each scalar call
is pure; removing identical duplicates preserves invalid detection and extrema.
This review is mathematical/source evidence, not measured GPU performance.

## Checks

- 112 selected tests pass, including actual Naga checks for nearest/interval
  launch, wave continuation and endpoint closures. Existing source contract
  assertion was changed from unconditional four-corner text to the new distinct
  bit-pattern enumeration contract; no archived hash was repinned.
- `tests/occupied-endpoint.test.mjs` independently compares enumeration against
  first-occurrence deduplication of the original four pairs, including signed
  zeros and point/interval combinations.
- Actual Chrome GPU `tests/occupied-endpoint-gpu.html`: 8,963 operand pairs,
  17,926 multiply/divide operations, 12,216 admitted and 5,710 rejected results.
  All result bound bits and validity match a separate original-four-corner GPU
  implementation. Zero GPU errors. Raw:
  `.air-agents/interval-unique-gpu-20261024.json`.
- Assembly and build pass, with the two existing terrain ESM warnings.

## Scene Baseline And Limits

Fresh preceding build d19f4e721a, fixed time12.5/camera/844x610, full 120-frame
profile: GPU median66.912256ms / p9571.3719808ms, nearest admission39.256064ms,
child clearance16.744448ms. Raw `.air-agents/interval-unique-before-20261024.json`.
This agrees closely with the preceding turn's67.73ms but is the actual current
A/B baseline.

Post-change app635336bbce/character5fa52e6d39, same settings byte-for-byte,
120 accepted serial frames: full GPU median56.098816ms / p9559.0577664ms.
Wave admission31.29344ms / p9534.3506944ms; child clearance13.43488ms /
p9516.515072ms. All51 observed passes timed, no omitted/invalid/truncated scopes.
This is a16.16% median reduction against the fresh66.91ms baseline, not display
FPS, a cold-start result or a pass of the10ms target.

Actual nine GBuffer/HDR pixel records around(670,346) remain bit-identical to
the preceding d19f4e721a capture; center HDR(.4892578125,.9677734375,1.755859375).
Queue still1655requests/overflow0/664complete materials, children319unknown or
inactive/2172accepted/817wave-blocked/2unresolved misses. Selected background
material and both children are bit-identical. Consoleerrors0. Full-frame
equality was not measured. The screenshot is diagnostic-panel-heavy, not a
clean visual-quality acceptance capture.

Raw evidence: `.air-agents/interval-unique-after-20261024.json` and
`.air-agents/interval-unique-game-20261024.{json,png}`.

Next optimization should address the remaining expensive nearest/child
traversals. A nearest-hit distance bound may avoid provably farther nodes, but
must retain interval overlap/tie and bounded traversal semantics; no pruning
change is part of this checkpoint. Do not optimize away actual optical branches.

The scoped checkpoint extends99d7e1e with the binding-free interval generator,
dedicated four test/QA files and this evidence note only. Its self-contained
Node tests and GPU oracle do not constitute a complete dirty-engine snapshot.

Do not infer full-frame equality, native/M4/VR acceptance, fast startup, complete
water optics or public delivery from these arithmetic checks. The full lake
requirements and 10ms frame target remain open.
