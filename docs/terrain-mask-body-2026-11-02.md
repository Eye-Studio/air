# Masked-Prefix Full Body Gate: Cost Closed

## Decision

Do not integrate or deploy this candidate. Full body outputs match, but the
uninstrumented isolated query workload improves only 0.7414% (1.687050 to
1.674542 ms/dispatch). This is not a useful solution to public Earth frame cost.
Do not pursue portable-certificate proof, whole-frame integration, source
packing, or unchanged retiming for this candidate on the strength of that result.
Public runtime remains dc851dcf; the full project goal remains incomplete.

## Executed Scope

`tools/terrain-mask-body-gpu-fixture.mjs` runs CURRENT assembled body Hit and
DistanceHit against the identical transformed functions. Full captured terrain
capacity and relief are bound; no CPU substitute for the global field query.
Corpus: 3418 captured Expand leaf rays, 384 reconstructed camera rays (not exact
primary/lens samples), 162 controlled patch-interior rays including nonunit
directions, six edge/outside rays and one outward ray: 3971 total.

Actual Vulkan NVIDIA RTX 3060 Ti, driver 617.42:

| Gate | Result |
| --- | --- |
| Naga, complete two-arm instrumented and cost modules | Four PASS |
| Full hit t/normal/ownership and distance t/ownership | All compared words exact |
| Instrumented branch witness | 3840 skipped global queries, 131 fallback rows |
| Baseline body results | 3848 hits, 123 misses |
| Deliberately omitted candidate | 27182 differing compared words; verifier rejects |
| Uninstrumented cost output | Exact; no private counters in either source |
| AB/BA cost | Four warmup, 16 pairs, eight dispatches per batch; insufficient gain |

Two exact-grid interior rays miss in BOTH original and transformed body queries.
Initial test incorrectly demanded a skip for every interior placement, even a
canonical miss. Final expectation requires a skip on an interior canonical hit
and fallback on its miss. No numeric tolerance or geometry comparison was relaxed.
These two misses are a retained canonical edge issue, not fixed by this candidate.

Independent Hilbert supplied verifier unit tests; coordinator added mandatory
expected resource stamps and exact reference row-count checks after review.
Final focused body/prefix suite: 113 PASS, zero skipped/failed, 0.808 seconds.
This is not a new full repository build or full-suite execution.

## Evidence And Reproduction

Tracked directory `docs/evidence/terrain-mask-body-2026-11-01/` contains complete
generated sources, inputs, fresh execution receipts and reports:

- `positive/run-69bfb03e-0957-40ea-8ea3-c994ad5f0c6f.json`
- `control/run-ab12d1f5-5c5e-4222-ab4b-7d757062d7b4.json`
- `cost/run-bd968a53-fb47-427f-8f6a-5dc85966abea.json`

Positive directory also retains the original atmosphere input receipt.
`captured-leaves/` retains its receipt, actual leaf bytes and matching resources.
Input SHA/executable SHA/report SHA and nonce identity are checked by the shared
execution reader. Older leaf receipt does not authenticate the raw leaf buffer;
the new generated reference pins its actual SHA. Do not claim stronger provenance.

From this worktree, with the original fixture executable still available:

```text
node --test tests/terrain-mask-body-fixture.test.mjs tests/terrain-mask-prefix.test.mjs
node tools/terrain-mask-body-gpu-fixture.mjs verify docs/evidence/terrain-mask-body-2026-11-01/positive docs/evidence/terrain-mask-body-2026-11-01/captured-leaves docs/evidence/terrain-mask-body-2026-11-01/positive docs/evidence/terrain-mask-body-2026-11-01/positive/run-69bfb03e-0957-40ea-8ea3-c994ad5f0c6f.json
node tools/terrain-mask-body-gpu-fixture.mjs verify-cost docs/evidence/terrain-mask-body-2026-11-01/positive docs/evidence/terrain-mask-body-2026-11-01/captured-leaves docs/evidence/terrain-mask-body-2026-11-01/cost docs/evidence/terrain-mask-body-2026-11-01/cost/run-bd968a53-fb47-427f-8f6a-5dc85966abea.json
```

The same `verify-control` command with the control directory/report must reject.
Instrumented timings are NOT accepted. Cost timings are isolated query-kernel
timestamps, not frame time or FPS. Host pipeline creation was 7.326/7.911 seconds
in the cost run, not a controlled cold-compile comparison. No ordinary browser
image, HDR/motion, native game, Metal, portable continuous f32 proof, or public
performance acceptance. No renderer manifest/RHI/default changes were made.
