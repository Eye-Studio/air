# Actual DXC Pass Timings

One explicit -TimeReport run of the same isolated DXC executable/compiler,
generated HLSL and fixed O3/IEEE/row-major arguments produced the SAME compiled
object SHAe11ce4348afcd981594348df101ff853fd349e7c1a987b16dd19ef0764cffd27.
No optimization pass was disabled beyond the preexisting matched Dawn workaround.
Process23.408s; printed pass wall Total22.9001s. These are compiler CPU/host
intervals, NOT GPU frame times or machine instruction costs.

| Printed row | Wall seconds | Printed share |
| --- | ---: | ---: |
| Jump Threading |7.3585 |32.1% |
| Inliner for always_inline functions |6.3819 |27.9% |
| Global Value Numbering, first row |2.5280 |11.0% |
| Global Value Numbering, second row |1.8019 |7.9% |

Loop-unroll rows are much smaller; this does not prove which source function
causes the expensive transformations. No parent/child totals or rounded rows
are summed to manufacture a phase boundary. Equal pass names remain separate.

tools/analyze-dxc-time-report.mjs validates a single complete four-column table,
finite nonnegative cells/percentages/final Total, fatalUTF8, bounded4MiB file
and explicit missing/truncation rejection. Actual log SHA-256:
a826f370554c209ff9dc409a34b819c65b89ae85d26c8a636f72d9c5fd29fbdc.
44tests include portable fixtures and actual retained log; no GPU inference.

Raw log/report/provenance, pass-timings.json and the combined test log:
docs/evidence/dxc-pass-and-body-query-20261106/. Reproduce with
native/tools/measure-dxc-source.ps1 -TimeReport, then
`node tools/analyze-dxc-time-report.mjs FILE`. The optional flag is QA-only;
ordinary compiler arguments remain unchanged.

Follow-up exact parent-branch fusion failed its predeclared Dawn gate and is
not admitted: docs/point-parent-call-fusion-2026-11-06.md. A genuinely independent
body-query prototype now exists, not ordinary activated:
docs/body-query-stage-2026-11-06.md. Do not repeat closed spelling/micro-fusion
variants or weaken quality/budgets in response to these compiler timings.
