# Relief Column Reuse: Cost Not Admitted

## Candidate And Invariants

Fresh post-wrap source profile: docs/nsight-post-wrap-2026-11-06.md.
Independent specialist identified four nonpolar globalReliefTexel calls that
repeat the same two wrapped longitude columns. QA-only
`tools/relief-column-reuse-capture.mjs` accepts source-pinned original217,
applies the published exact-wrap transform, and reuses those two columns in
Expand/Lighting/Solar. It adds globalReliefWrappedTexel, otherwise identical to
the existing helper except its input is already wrapped. Both pole branches,
row clamp, read bounds, integer address association, read order and floating
expressions remain unchanged. No neighboring-column assumption or approximation.

Readonly storage is immutable through these calculations; sharing deterministic
integer results therefore preserves the four addresses and sampled operands.
Valid headers bound width2..4320/height2..2160, so clamped row addressing remains
within i32. Moving two pure wrap computations before reads changes no storage.
Selected executable CPU equivalence fixtures are additional evidence, not a
portable floating-point certificate or proof of browser/native image parity.

Three focused tests PASS: source pins/drift/reinjection; actual captured source
surgical replacement and payload/metadata/settings/dependency/schedule identity;
address/value/read-order equality over seams, i32 extremes,262valid dimension
pairs and truncated/complete storage sizes. Only the two new QA tool/test files
are worker implementation; ordinary shader generation remains unchanged.

Candidate SHA
`09f98ed43c040ffe67471fc59b4a01e3be6f506996fb0c37b8c8067ab61947f9`;
baseline SHA
`b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`.
Same existing EXE and original217 provenance as the accepted exact-wrap study.
All5candidate modules PASS Naga, then actual Vulkan pipelines/two-draw smoke.
First Solar creation23331.959ms is an observation, not faster-startup acceptance.

## Controlled Cost Decision

One Vulkan A/B/A,20draws per arm,16reheats,first4excluded:

| Arm | Median ms | p95 ms |
| --- | ---: | ---: |
| Published-wrap before | 19.152240 | 20.124480 |
| Column reuse | 18.623712 | 19.745152 |
| Published-wrap after | 19.243152 | 20.420128 |

Gain2.760..3.219% is below the unchanged5% gate against BOTH controls.
NOT ADMITTED. No DX12 sweep, alternative helper spelling, production integration
or deployment. Do not round up or relax the criterion after observing results.
Compiler CSE/live-range effects are possible explanations, not diagnosed causes.

All60cost outputs plus2smoke outputs preserve native SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
zero nonfinite, original460browser halfword differences/max0.087890625. The
strict childexit1 remains; surrounding shell/diagnostic success is not parity.
Raw compressed logs and generated gate result:
`docs/evidence/relief-column-reuse-20261106/`.

One Codex specialist authored/reviewed the scoped QA transform/tests; coordinator
independently inspected it and ran Naga/GPU/cost gates. No paid Cursor retry,
new terminal windows, driver/cache/clock/counter/security/TDR changes. Owned
profiler and replay processes ended. Public runtime remains b58a9c823.
No browser image/FPS/startup acceptance in this continuation. Full original
performance/geography/water/platform goal remains ACTIVE.
