> Historical snapshot recovered on 2026-11-16 from commit `4546cdee9`.
> Paths, servers, processes and release state below describe that dated run,
> not the current workspace. No experiment was rerun during recovery.

# Glass Solar Split: Clean Scene Validation

## Candidate And Scope

Candidate `cbc4e16d6e9dcba68d4107d9b8ce1873e90d3611` is a selective child of
main `95f75e3c98a59e08938bbaea7d0e2f406a2ce2a2`. Its source snapshot is
`.air-agents/release-validation/menu-route-96812632`; the separate-index receipt
is `.air-agents/glass-visibility-live-v4-release.json`. It checked 2125 source
blobs while preserving the normal development index. This is not the complete
development branch or a public release.

The shared Glass solar visibility stage remains opt-in. The candidate keeps
main's aggregate Glass base reads, not the development indexed-base experiment.
Consequently the earlier standalone production compile observations in
`glass-solar-production-2026-10-30.md` are not exact candidate compile timings.
Measure this artifact independently before making scene-cost claims.

## Checks And Corrections

- Full clean Node suite: 2428 pass, zero fail, one skip, 55.663 seconds;
  `AIR_WGSL_VALIDATOR` points to the local Naga validator.
- Native candidate V3 checked successfully in 16.53 seconds with the new stage
  enabled. V4 changes only diagnostic writer/test expectations, not native source.
  Cargo/Naga checks do not prove native GPU execution or visual parity.
- V1 contained two accidental EOF diff markers; syntax checks now precede
  candidate source hashing. That failed artifact was never installed.
- V2 frozen Direct hashes were from the development tree. Independently executing
  main's builders in the same snapshot context established the unchanged main
  full/dry Direct bytes before updating only the clean test oracle.
- V3 exposed seven old mocks missing two QA booleans and a diagnostic writer
  resolving a missing scratch directory before rejecting an outside path.
  Mocks now declare those booleans; the writer rejects invalid lexical scope
  first and retains the realpath/symlink and exclusive-create checks.

## Runtime Gate

Build passed in 146.5 seconds: `app.a7361af089.js`, revision cbc4e16d,
dirty=false. Existing sole HTTPS4173 serves this local candidate, with prior
d214 artifact recoverably retained at `.air-agents/dist-before-glass-visibility-cbc4e16d`.
Independent Codex reviewer Russell found no actionable V2-to-V4 delta issue;
review was source-only, no duplicate GPU/compiler job. Cursor's previously
recorded executor circuit breaker remains in effect; no paid retry occurred.

## Actual Full-scene OFF/ON: No Promotion

Same existing Chrome tab, same cbc4e16d artifact and fixed planet-shadows
camera/date/seed/settings, full relief35/12|terrain/16/2880/1072, four prepared
photo layers, all required pipelines ready. Each manual burst submitted240
scene frames and retained120 GPU samples, no skips or query truncation.

| Mode | Full GPU Median | Trace | Direct | Glass | Atmosphere |
| --- | ---: | ---: | ---: | ---: | ---: |
| OFF | 42.795008ms | 7.536640 | 18.907136 | 3.080192 | 10.944512 |
| ON | 43.745280ms | 7.667712 | 18.841600 | 4.423680 | 11.075584 |

No whole-frame win; the new Glass stage is materially more expensive in this
case. These unlocked sequential samples do not prove an exact causal cost of
0.950272ms, but they are sufficient to reject performance promotion. Finite
clock captures accompany both bursts; do not claim per-frame locked clocks.
No reverse run was needed to reject a candidate with no demonstrated gain.

Actual solar compile observations: baseline glassSolarLighting107951ms;
split visibility20854ms + lighting89969ms =110823ms. Longest single stage is
shorter, but the sum is approximately2.7% higher. Baseline-first, cache/order
uncontrolled: NOT a universal cold-start comparison. Unchanged core passes
also recompiled after navigation; document-local reuse is not disk-cache proof.

JPEG display ROI x0..846,y256..899 (1636404 RGB components) is exactly equal.
This excludes diagnostics and is not an HDR bound, ordinary Earth image-quality
acceptance or native GPU validation. The inherited matte fixture objects and
coarse floor remain unsuitable as final artistic acceptance. Console errors
are empty. Both menu returns removed all bounded-burst controls/report elements;
the older QA label/terrain text remains in the menu DOM, a separate cleanup gap.
No scene compiler or GPU burst is left running.

Evidence: `docs/evidence/glass-solar-scene-2026-10-30/` contains reports, actual
compile logs, console, AX, images, clock samples and ROI comparison. Full Node
and native check logs remain in the ignored candidate workspace.

Decision: CLOSED/NO PERFORMANCE PROMOTION. Keep the experiment defaultOFF;
do not deploy or repeat this unchanged A/B. Earlier development-profile compile
gain does not supersede this exact clean-artifact result. Next performance work
must target the measured dominant Direct/atmosphere cost or a measured workload
admission policy for the already-demonstrated aerial-field ground saving, not
add another unconditional stage. All original game/native/quality gates remain.
