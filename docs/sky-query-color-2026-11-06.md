# Complete Captured Sky Branch: Numeric Pass, GPU Cost Rejected

Successor to `docs/sky-query-gpu-2026-11-06.md`. The complete secondary-sky
color now executes through a split graph. It is NOT an ordinary renderer change
or a complete Solar/whole-scene acceptance result. Do not activate this graph.

## Shared Implementation

- `sky-volume-query-gather.mjs` derives the canonical atmosphere path prefix,
  clips it with the CURRENT view-body root, and emits twelve Sun blockers at
  the exact original sample positions with the original optical-depth bias.
  Request readiness alone is insufficient: poisoned/nonfinite upstream roots
  do not admit a path. Source contracts reject changed sample counts/arithmetic.
- `sky-query-resolved.mjs` appends three clones of the original optical-depth,
  atmosphere integration and sky functions. Only root reads and corresponding
  signatures/calls change. The four density samples and twelve-step sequential
  scatter/transmittance reduction retain all other original bytes.
- `sky-query-color-stage.mjs` selects that resolved closure or an independent
  canonical direct-call reference. Both use unchanged tile/view pixel helpers
  and a shared TARGET viewport, not a local-eye width applied to target pixels.
  Missing/nonfinite required roots leave the output poison untouched. Records
  are read-only; output is a separate16-byte float4 color record.
- The generic batch owner now certifies complete root recording and requires
  dependencies on the same device/snapshot/view/frame/encoder. Partial root
  recording cannot certify downstream work. It still does not submit itself.
- `sky-query-fixture.mjs` shares the pinned capture/source/record loader between
  diagnostics. The scene-buffer reader has a five-ID allowlist; added sphere/box
  data are hash-verified against both captures with all previous byte caps intact.

These modules remain prototype-only. No default scene, settings, shader profile
or resource allocation in the ordinary application changed.

## Actual GPU Result

`tools/sky-query-color-dawn-qa.mjs` runs these five passes:
first gather -> first root -> dependent volume gather -> volume root -> color.
It uses the exact post-Expand Vulkan-produced records and published captured
scene bytes on real Dawn/D3D12 RTX3060Ti (driver32.0.16.2114). Reference calls
canonical getSkyColor directly from the same records/scene. This is a fixed
captured mono secondary-sky branch, not browser/native Expand parity, arbitrary
scene/motion coverage, an ordinary image, or full Solar opaque lighting.

65,536records/5,087sky records:262,144color words match bitwise, including
inactive poison; zero nonfinite live values or inactive writes. All15,261live
RGB components are positive; alpha is1. Color SHA:
`02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d`.

Two real GPU negative controls leave ALL262,144color words poisoned:
the first root returns without writing, or the volume producer publishes a
different readiness generation. The former specifically tests that request
readiness cannot masquerade as completed root output. Validation/uncaptured
errors/device losses0, child exit0. No tolerance was applied.

Independent retained-readback verifier/tests check exact artifact extents/SHA,
full float-word identity, finite nonblack live colors/coverage alpha, untouched
inactive records and both controls. Rehashed semantic mutants still reject.
Retained final/warmed/initial/rejected-typed logs and four final gzip readbacks
are in `docs/evidence/sky-query-color-20261106/` (~127KB color payloads).

## Compilation And Rejected Runtime Gate

Final same-process pipeline creation milliseconds:

| Working Kernel | ms |
| --- | ---: |
| First gather | 15.5034 |
| Shared root, reused for first and volume dispatches | 1509.1930 |
| Volume gather | 17.6851 |
| Color/reduction | 151.9740 |
| Canonical single-stage color reference | 14883.8902 |

Working candidate total1694.3555ms vs14883.8902ms reference is an observed
different-source pipeline comparison, not universal startup/cache/FPS proof.
The extra negative-control pipelines are QA, not ordinary working-stage cost.

GPU timestamps cover every pass, including producer overhead. After three
discarded paired warmup rounds, seven further rounds alternate ordering; every
sample's color remains bit-identical. Final medians:reference6.5536ms versus
candidate11.337728ms, with the first root the largest candidate pass. Another
run exhibited a large timing-regime change mid-series; clocks were not sampled,
so do not compare absolute values across runs or claim controlled foreground FPS.
None of the observed within-run data establishes a performance win. The cost
gate is REJECTED, not waived because compilation improved.

One typed-first-root candidate recomputed known view origins/uniform Sun
direction in the kernel. It preserved color identity but also failed cost:
its own stable tail reference~3.60ms/candidate~6.36ms, first-root compilation
5387.75ms instead of generic~1527.97ms. The speculative factory was removed,
not left as unused renderer code. Its exact WGSL/layout and logs are retained
under `rejected-typed-*`. Do NOT repeat it unchanged or reopen the earlier
closed camera-context/header-memo experiments.

## Verification And Next

96focused Node tests pass/0skip/0TODO. Ordinary pass assembly still succeeds;
new volume/color/reference modules pass actual Naga AND actual Dawn pipeline
execution. This is not a full repository build/test or native-host/Metal result.
One Codex specialist implemented/reviewed source clones and color-stage tests;
coordinator integrated the graph, independent readbacks and cost measurements.
Cursor breaker remains; no paid retries. All owned GPU jobs are terminal.

Next action is geometry-query scheduling/coherence and work attribution in the
first root, NOT another color-formula rewrite or immediate ordinary integration.
Mixed view/Sun request classes currently share a generic kernel. Coherent
typed work queues are a hypothesis to investigate, not an implemented speedup.
Preserve full numerical controls and include ALL added passes in any cost gate.
After an actual component cost win, validate complete Solar (including opaque
lighting), full frame identity and ordinary runtime before promotion. Full
original goal, browser visual/FPS, native parity and public release stay OPEN.
