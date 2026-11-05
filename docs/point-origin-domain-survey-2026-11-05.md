# Point Local-Domain Opportunity Screen

## Existing Method, Not A New Optimization

`shaders/webgpu/global-relief.js::globalReliefPointLocalTrace` already computes
signed bilinear derivative intervals from 16 nodes covering a 3x3-cell rectangle.
Its steps expire at the rectangle boundary. Point/parent blend domains retain
their separate conservative spatial bound. `point-sample-fusion.mjs` reuses the
same method with the current invocation's frame/coordinate, not a history cache.

Independent Codex read-only history review confirmed the method originated in
09aaf7b53 and its directional successor shipped in 3ff2ca6d2. The original
cold-loading failure did not reject the local derivative method. See
`planet-wide-rays-2026-10-27.md` and `relief-directional-runtime-2026-10-30.md`.
No worker code, build, GPU dispatch or paid Cursor retry was used for that review.

## New Narrower-Domain Screen

The materially narrower question was replacing the 3x3 domain with one cell,
without changing the existing 0.125-cell edge guard. Before any new shader
implementation/compilation, `tools/survey-point-origin-domains.mjs` inspects the
authentic frame75 packet and all5052 captured secondary-ray origins. Both inputs
are SHA-256 pinned; production single-point packet admission validates the schema.
The point projection follows the canonical formula in CPU float64 arithmetic.

Result in `evidence/point-origin-domain-survey-20261105.json`:

- All5052 origins are inside the point support; 2971 occupy cell142,143 and
  2081 occupy143,143.
- Existing 3x3 edge-domain test admits5052; a one-cell domain with the SAME
  edge guard admits ZERO.
- Maximum nearest cell-edge distance is0.112552244862 cells, below0.125.
  Coordinate ranges: x142.914877285..143.112552245,
  y143.090325689..143.238990260.

This does NOT measure later trace positions, safeDistance admission, GPU/f32
behavior, directional derivative improvement, root equivalence or frame cost.
It does not prove that all smaller-domain methods fail. It does remove the
justification for blindly implementing this substitution as a fast path for
these initial queries. Do not shrink the guard as a parameter-rescue experiment:
that requires a new segment-wide bound/roundoff certificate, not this census.

## Reproduction And Next Decision

```text
node --test tests/point-origin-domain-survey.test.mjs
node tools/survey-point-origin-domains.mjs <absolute-authentic-fixture-directory>
```

The directory is the already-staged
`ROOT/dist/tests/fine-parent-secondary-qa-20261104-current-v1`; this tool creates
no browser tabs, pipelines, server processes or altered capture inputs. The five
focused tests cover projection axes/hemisphere fallback, exact edge exclusion,
support boundaries, invalid input, missing captures and corrupt capture identity.
Final focused suite (survey, point boundaries, trace bounds and fusion
registration):30PASS/0FAIL/0SKIP in1.564s. No WGSL or runtime changes require a
new GPU acceptance claim; none is made.

Decision: no production patch or heavy GPU trial for this origin-only hypothesis.
The primary Earth bottleneck remains open. Any follow-up here needs actual
iteration-distribution or expensive-pass attribution identifying a materially
different opportunity; do not repeat already-closed parent-domain, 4x4 summary,
root-context, sorting or DDA-corner experiments. Public runtime b9548fb2 is
unchanged; no new deployment or FPS improvement is claimed.
