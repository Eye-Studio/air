# Current Body Query Attribution

No renderer/default changes from these diagnostics. All run on actual Vulkan
RTX 3060 Ti/617.42 using the tracked original body fixture inputs. Independent
Fermat verifier tests exposed shape/numeric/count holes; these were repaired
without rerunning GPU sources. Numeric/counter output is not a frame-cost proof.

## Recorded Measurements

- Mixed3971-ray local-query omission: canonical1.634844ms, omitted1.623528ms
  per dispatch (0.6922%). This deliberately changes3844rows/19220words and is
  NOT an optimization or equivalent scene. Native two-arm AB/BA16pairs/eight
  dispatches, four warmup; fresh receipts under terrain-local-cost-2026-11-02.
- The earlier mixed-corpus masked-prefix cost result is not automatically
  representative of captured reflection rays: synthetic/reconstructed rays
  include120misses. A materially different captured-only follow-up retains
  EXACT3418 original Expand origin/direction records, no fabricated rays.
- Captured-only canonical/prefix: all compared outputs exact,3418hits. Cost
  .585428/.567940ms (2.9872%). Still insufficient to justify integration or
  pursue the open portable-f32 certificate; candidate remains CLOSED.
- Actual loop instrumentation on3971rays: captured3418 total16060root steps,
  12714DDA steps,36568global-field calls; maximum98root steps per row (both
  full and distance calls combined). Reconstructed384:20512root steps,
  1464DDA steps,14920field calls, max484steps. NO fixed-state iteration observed
  in any row. Do not implement an alleged fixed-point cure without evidence.
- Instrumented loop outputs retain all47652 canonical original words EXACT
  versus the saved uninstrumented mixed-body baseline. Counts are not timings.

Generated modules were Naga-validated before the local-omission and loop runs;
captured-only kernels are byte-identical to the earlier validated cost kernels,
with only the input/output/dispatch extent changed. No new source-complexity
or cold compilation claim. Host cache makes compile time incomparable.

## Sources And Receipts

`tools/terrain-local-cost-attribution.mjs`,
`tools/terrain-captured-body-cost.mjs`,
`tools/terrain-body-loop-diagnostic.mjs`, and
`tests/terrain-body-diagnostics.test.mjs`.

Tracked artifacts in docs/evidence:

- terrain-local-cost-2026-11-02/run-863514ac-8e5d-4ed0-ae9a-a248324b9974.json
- terrain-captured-body-cost-2026-11-02/run-e0690350-0b7c-43c8-897f-b774b779a948.json
- terrain-body-loops-2026-11-02/run-ab6e13f8-4494-4c4a-9039-fdc8f4590fbb.json

Each CLI accepts generate/run/verify, then atmosphere directory, leaves
directory, output directory, and executable/report. Use the existing tracked
terrain-mask-body-2026-11-01/{positive,captured-leaves} inputs. Exact regenerated
bytes/execution nonce/executable/report hashes are mandatory. There is no
automatic paid/GPU retry. No public, native game, Metal, or full-frame acceptance.

## Separate CPU Work

Public ordinary Earth still shows expensive CPU packet preparation; source
performs15world.surfaceViewDetailInterest rays every display frame for imagery
residency, in addition to the camera-centre query. This is IO planning, not
physics or GPU geometry. The current separate sampler candidate budgets ONLY
that15-ray hint to100ms with immediate data/projection/jump/turn invalidation.
It is not evidence that global GPU transport is fixed. Native total feature
parity and public performance remain open.
