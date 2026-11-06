# ERP Row Validation: Cost Not Admitted

## Scope

Source-informed QA candidate after the published exact longitude-wrap guard,
not another iteration on the rejected empty-prefix/hierarchy/trig methods.
`tools/erp-row-validation-capture.mjs` accepts original217, applies the existing
wrap transform, then changes only parentERPDirectionalTrace in Expand and Solar.
Lighting has no such helper and remains wrapped-identical, as do Prepare/Compose.
Initial transform rejected that missing helper before file creation; actual
source inspection restricted the two admitted stages before GPU work.

One boolean accumulates the existing four-row range predicates. Invalid-data
return moves after the four-row loop and BEFORE basis/rate computation. All
valid-row math, bounds, sample counts and final fallback remain unchanged.
Invalid rows can trigger additional readonly loads and unused derivative math;
preexisting array/range guards cover the full16nodes. No writes or addresses
change. Four tests cover112invalid row/lane inputs (NaN/Inf/out-of-range/extrema),
4096valid f32fixtures, source pins/drift/reinjection, exact unaffected source,
payload/layout/settings/dependency/schedule identity. Selected CPU samples are
not a universal floating-point proof or backend nonfinite acceptance.

Baseline wrapped capture SHA
`b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d`;
candidate SHA `416bf8f76b9edcadf75836023ab42f33a7a8211a1d5112701e273d58c7e9cbd4`.
Same original217/EXE hashes as docs/relief-wrap-fast-path-2026-11-06.md.
All5actualcandidate modules pass Naga compilation, then Vulkan pipelines and
two-draw smoke ran. New Solar pipeline first creation took24758.0108ms: this is
NOT evidence of faster startup or an isolated controlled compiler comparison.
No driver-cache clearing, settings, clocks, counter permissions or TDR changes.

## Cost Decision

One same-EXE Vulkan A/B/A,20draws/arm,16reheats,first4excluded:

| Arm | Median ms | p95 ms |
| --- | ---: | ---: |
| Published-wrap baseline before | 16.964224 | 18.530912 |
| Deferred validation | 16.868272 | 16.997280 |
| Published-wrap baseline after | 17.016752 | 17.671968 |

Gain0.566..0.873% fails fixed5% against BOTH controls. NOT ADMITTED. No DX12 cost
sweep, loop spelling/unroll/boolean-layout variants, production integration or
deployment. Native60costoutputs retain SHA
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
0nonfinite and original460browser halfword differences/max0.087890625. Strict
childexit1 is preserved, not a tolerance override or browser parity acceptance.
Raw compressed three-arm logs/generated cost.json:
`docs/evidence/erp-row-validation-20261106/`.

Independent Codex worker reviewed actual bounded reads/control flow and authored
the four tests; coordinator scoped/pinned/generated/validated/measured. No paid
Cursor retry. Do not repeat this validation-movement family unchanged. Public
runtime remains b58a9c823; this work does not ship another renderer change.
Full performance/startup/geography/water/platform goal remains open.
