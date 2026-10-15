# Rejected indexed glass expansion

## Hypothesis And Result

After successful indexed composition (`glass-stored-compose-2026-10-16.md`),
tested writing `continuationExpand` output directly to indexed storage instead
of returning a complete `GlassContinuationParent` value. Derived the writer
mechanically from the unchanged value oracle, preserving initialization and
all branches/operations. No optical rays, atmosphere or quality were removed.

Actual Vulkan RTX3060Ti Orbit,640x360,120 warmup +120 measured frames, same
first-tile diagnostic mode:

| Median ms | Prior compose-only | Indexed expand candidate |
| --- | ---: | ---: |
| Whole GPU encoder | 41.547776 | 43.277312 |
| First-tile expand | 1.181696 | 1.292288 |
| All remaining glass tiles | 22.870016 | 24.595456 |

Report passed existing scene gates, but there was no performance benefit.
Candidate REJECTED, not promoted to selected browser or public release. The
single comparison is not a universal causal benchmark for indexed writes.
Successful indexed COMPOSITION remains production; expansion uses its previous
value-based implementation. Native shader compilation alone cannot accept an
optimization and the caller need not be changed solely for source consistency.

## Validation And Diagnostic Retention

Primary `shaders/webgpu/ray-glass-transport-builder.js` retains the stored
expansion writer only in diagnostic `helpersWGSL`. NONE of the generated
production stage files contains it; production `expandMain` calls the value
oracle as before. `tests/glass-stored-expand.test.mjs` enforces this boundary.

Initial Naga build rejected an unused writer in read-only compose source
(`InvalidStorePointer`). Including it only for writable sources fixed the
candidate. After rejection, it was removed from ALL production sources, not
left as another permanent shader variant.

Actual Vulkan diagnostics using primary `native/tools/glass-continuation-fixture.mjs`:
-370 tiled stored-expand/stored-compose cases PASS,24 tiles,63504B scratch.
- Same cases with poisoned parent waterMode/exiting/fresnel/skipAtm PASS.
- Omitting the required parent clear genuinely FAILS case0 at0.09939831 vs
  0.21996, unchanged numerical tolerance.
-370 three-parent expansion witnesses PASS. All three destination indices are
  exercised, all parents poisoned, input leg weights1/.5/1.5, independent CPU
  weighted-sum oracle and original direct GPU reference.
- Wrong destination `[0u]` mutation genuinely FAILS case0 at0.21995999 vs
  0.65988004, unchanged tolerance.

Independent Codex Volta source review found no implementation/aliasing defect
and confirmed production reversion. Its initial nonzero-destination coverage
gap was addressed. Remaining diagnostic limit: three legs share expansion
geometry/material inputs, so input-index swaps can escape that witness alone.
Do not present the rejected diagnostic as fully certified indexed expansion.

Primary37 affected JS tests PASS. Candidate default-Jolt native182PASS,
5ignored/zero failed/filtered,24.69s. Final restored app build PASS14.75s.
The first restore link attempt failed because the diagnostic process still
held the EXE; waited for that process/session to terminate and retried once.
No user process was killed or duplicate renderer launched.

Restored EXE SHA256:
`409E87A99054CCEB53ED85B5426703978A296CD035763ADCC0F2C6CBA7201A5D`.
Primary source blobs: builder043a9544e1533b7eb3457d5295da2bfc0d82efe1,
fixturefc4019cf31e89bce609f132defe3ae7d53f726a2,
testdc5ebac7602b6c63c6e646dd94b088d42916db21.
Local logs/fixtures: `.air-agents/glass-stored-expand*20261016*`;
candidate scene `.air-agents/orbit-stored-expand-20261016/report.json`.
Restored control `.air-agents/orbit-expand-restored-20261016` completed exit0,
passedtrue120samples. GPU41.525248ms, first-tile expand1.175552ms and compose
0.142336ms: the accepted compose-only performance is restored. This paired
restoration strengthens rejection of the indexed-expansion candidate.

## Next Work

Retain accepted compose-only graph, then target
measured remaining glass/direct work or intermediate base loads. Do not promote
this failed experiment or infer that all large values must become storage
writes. Native full parity, web/M4 images/performance and original world/water
delivery gates remain active. Stable feature branch before this evidence is
619bb995; public/main remains unchanged, no deployment for this experiment.
