# Post-Wrap Hardware Source Profile

## Capture And Provenance

One new bounded profile uses the published exact-wrap capture SHA
`b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`,
not the pre-wrap original217 source. Same existing specular-replay executable
and unchanged Vulkan replay inputs as docs/relief-wrap-fast-path-2026-11-06.md.
Nsight 2026.3.1: one submit, requested50ms, timeout60s, Ampere GA10x,
Top-Level Triage, realtime shader profiler,4096cycles per sample interval;
8repeats/0reheats, screenshots off, clocks unaltered. No permission, driver,
security or TDR changes. User's manual counter-policy restoration remains later.

Actual local trace23538609bytes, SHA
`668f712bf2f7c4574fe2188c880f84b4896650b125fc4e9da2dcaeee5c65d334`.
GUI opens responsively around1.8GB, then closes; owned profiler/replay processes
are confirmed terminal. Do not reopen the old1.1GB/23GB-working-set recording.
Actual interval137.83ms includes initial resource uploads; requested50ms is NOT
a hard total interval cap. This is NOT a steady-state frame-time comparison.

Retained compressed source tables, pipeline-prefix table, exported event/frame/
regime TSVs and generated associations live in
`docs/evidence/nsight-post-wrap-20261106/`. Manifest records raw byte hashes.
Private REPRO_INFO and proprietary trace are deliberately not tracked.

## Current Associations

| Function | Expand samples | Solar samples |
| --- | ---: | ---: |
| All instructions | 795742 | 696195 |
| parentERPDirectionalTrace | 92941 | 51818 |
| pointFusionLocalTrace | 77314 | 35871 |
| intersectGlobalReliefDistance | 48964 | 36144 |
| globalReliefCoarseHeight | 46928 | 34326 |
| globalReliefWrapX | 43298 | 35414 |

Expand16837source rows; Solar14562. Both have zero unassigned function/OpLine
samples in these selected exports. Both still contain the two fallback OpSRem
instructions, with ZERO sampled counts on them. No-sample is not never-executed.
Wrap now has5.44%/5.09% of selected shader samples; do not translate that into
recoverable time or compare absolute counts with the different pre-wrap trace.

Static reports remain Expand80registers/thread,24warp limit; Solar96/20;
Prepare50/32, Compose39/32, Lighting96/20. Static reports do not prove measured
occupancy, spills or the resource limiting performance. Pipeline CSV tails stay
unmapped even for equal-width rows. UnknownHL/SPIRV remains: OpName/OpLine
supports syntactic associations, not SASS, hardware-PC mapping or causal stalls.

Instrumented pipeline-creation observations: Prepare12.397ms, Expand2751.247ms,
Lighting8499.809ms, Solar26119.805ms, Compose14.735ms. Not a controlled compiler
comparison and not Chrome/Dawn startup acceptance. Recorded native images retain
SHA6b935978.../0nonfinite/original460browser differences/max0.087890625; strict
childexit1 remains. Profiler exit0/export success does not waive image failure.

## Decision And Verification

37source/pipeline/regime/PCSampler tests PASS,0skips, including both new tracked
source fixtures, sample conservation and retained-but-unsampled remainder rows.
No renderer change or runtime deployment from profile retention itself.

Independent Codex shader specialist identified four nonpolar bilinear texel
calls that repeat the same two longitude wraps. Next isolated candidate shares
only those integer column results between rows, preserving poles, row clamps,
read bounds, integer address association, load order and floating expressions.
Driver CSE or increased live ranges may erase savings; no predicted speedup.
Actual QA source pins/equivalence, Naga and native identity passed, but cost
gain2.760..3.219% fails fixed5% A/B/A: NOT ADMITTED. See
docs/relief-column-reuse-2026-11-06.md. No shared source integration or deploy.
No paid Cursor retry after its
documented provider circuit breaker. Full original goal remains ACTIVE.
