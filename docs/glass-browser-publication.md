# Browser Glass GPU Publication

## Reproduce

Serve the repository root, not dist, with
`node tools/static-server.mjs . 4176 127.0.0.1`, then reuse the existing browser
tab at `/tests/glass-publication-gpu.html`. Loopback is a secure-context GPU
diagnostic; the actual user LAN/public application remains HTTPS.
The page loads production scene particles, vessel, surface parameters and WGSL,
uses the production RHI owners, fences copies and shows JSON in `#results`.
Loaded LF-normalized source SHA256 is evidence to compare with the local file,
not an automatic identity gate. Keep browser and Vulkan acceptance separate.

## Initial Publication Fix, 2026-10-04

Original shader SHA86a5dcf1627ebb5cccae03db3cde8f14caed690ec8a9085a181de8c091da2ba2
on browser NVIDIA/Ampere produced zero header with status[0,2700,187868,0].
Diagnostic recomputation found all five rejection guards false while combined
`failed` was true (counter3 reason32). The exact same input passes Vulkan.
This isolates an expression/codegen discrepancy; the precise compiler/driver
cause and other-platform behavior have NOT been established.

`shaders/compute/liquid-surface.wgsl::surfacePublish` now accumulates the SAME
five predicates with independent `if` statements into an invocation-local
boolean. No thresholds, array limits, pose guards, buffers, failure flags or
rollback/publication semantics were relaxed. Predicates have no writes and
short status/vessel reads remain guarded. Separate phases and stable resources
are required; this is not an atomic header/payload transaction across dispatches.
Existing malformed short-buffer rollback restores only the shared extent.

Final browser shader SHA69971794ca4a5efbbe8b271c462c00015747e7fc8611099d6fb6eb77b82ef83f:
production/diagnostic header=[1,1,15,12,15,.5,1,0], status[0,2700,187868,0].
Compiled regression witness restores the old expression and again produces
zero header/reason32. Invalid quaternion negative rejects with status[1,0,0,0]
and zero field. Evidence: .air-agents/glass-publish-browser-final-diagnostics-20261004.json.
Actual Vulkan full2700node seed oracle and10growth cases including4rollback
negatives pass; results glass-publish-explicit-checks-vulkan-20261004.json and
glass-publish-growth-results-20261004.json. Independent Codex Huygens review
01a1051c-bb0a-7e90-84fb-9bfcbba87c2e found no blocking equivalence/race finding.

## Density Capacity Fix (2026-10-04)

The first-step failure below is now historical. A new diagnostic tags every
false return inside capacities_ok/scalars_ok: buildCells still rejects, but no
helper false-return tag fires. Capacity-only accumulation fixes the rejection;
scalar-only accumulation does not. Restoring early capacity returns reproduces
it. Exact compiler/driver cause is not established.

Production capacities_ok now accumulates the SAME seven rejection predicates
in an invocation-local valid flag. No indexed reads, thresholds, ABI changes,
failure writes or iteration reductions were added. scalars_ok and params_ok
remain unchanged. Independent Codex Gauss review found no equivalence/access/
race regression; Cursor density-browser-guard-review-20261004-f085c74a completed
read-only142.911s with no changes and identified entry-dependent helper codegen
as a hypothesis, not proven cause.

Browser production full frame (3substeps/4iterations) root status[0,9153,0,0].
Deliberately short constraints binding rejects with root[1,966,0,0]; no GPU
errors observed. Evidence: .air-agents/glass-density-capacity-production-negative-20261004.json.
Reproduce the diagnostic page with ?parameterReturns=1. The regression helper
changes only capacity return control flow; its unit round-trip checks equivalence.
Vulkan liquid-density-probe passes14fixtures/1238numerical particle cases,
including5rollback cases, with existing tolerances. Commands:
`node native/tools/liquid-density-fixture.mjs .air-agents/density-capacity-fix-fixtures-20261004.json --pressure --large`
then `native/target/debug/liquid-density-probe.exe shaders/compute/liquid-density.wgsl .air-agents/density-capacity-fix-fixtures-20261004.json`.

Actual main Glass runs beyond99simulation seconds without the previous root
stop. 512x403 image still shows limited optical/reconstruction quality; submit
FPS is RAF cadence, not measured GPU performance. Pouring, volume, puddles,
tension, high-resolution cost and native playable parity remain unaccepted.
Current build app.a30bca8e9c.js/character.a0fbd1b111.js is local, not public.

## Historical First-Step Failure

Actual browser scene now draws glass/water but stops with root1/surface0.
Density first-step trace: clearCells status[0,0,0,0], buildCells[1,0,0,16]
in the tagged diagnostic. Bit16 maps to original liquid-density.wgsl line240,
the `!params_ok()` rejection. Independent per-particle capacity/scalar/cell
diagnostics report no failed predicate. Root capacity splitting, density
helper splitting and four explicit caller guards do NOT fix this failure.
Those trials remain diagnostic-only: production density/root SHA hashes still
match v10. Do not repeat or promote them as fixes.

Trace wrapper inserts read-only copies AFTER production pass.end(), before the
next existing pass; it does not alter shader parameters/dispatches. Diagnostic
word3 repurposes production counters, not an unused channel. It never replaces
the actual failure flag. Diagnostic-owned buffers retire after a fence, or after
explicit diagnostic-device destruction/loss on fence rejection. Focused cleanup
tests cover disposal rejection; this is not general host lifetime acceptance.

Full1247JS tests pass37.582s; web build app.eab4b9adfd.js/character.a0fbd1b111.js
passes. Source assembly also passes, not an additional compilation gate.
Pouring, visible mass, puddles, capillarity and matched performance remain open.
No release commit/push/public update. Rebuild/reverify a new candidate after
the remaining simulation failure is fixed; v10 predates this production fix.
