# Fixed Relief Storage Qualification

## Contract And Limits

This is a compile-only tools experiment, not an ordinary RHI change. The current
single-v3 schema permits at most 10,744,285 floats / 42,977,140 bytes: header16,
coarse4320x2160, fine602x602, descriptor40 and point1025x1025. Fixed capacity is
independent of tile revisions, unlike specializing shaders per logical packet.
The existing world buffer is20,635,844B; Lab uses64B. No allocation is changed.
World storage is scene-owned, not per eye; transactional replacement would
temporarily require both buffers. Native padding/device limits remain open.

The candidate changes only binding18 array type and its arrayLength expressions.
A separate runtime-array layout control has the SAME43MB minimum binding size.
No root budgets, fields, detail, robustness toggles or passes are changed.
This does NOT prove malformed/truncated packet equivalence: enlarged capacity
must never authorize stale tail descriptors. A production version requires
immutable logical-length admission and generation-coherent upload ownership.
v4 and disabled scenes must retain compatible generic banks, not this layout.

## Predeclared Compiler Gate

Reuse exact original current-Solar control25217.2625ms from the immediately
preceding Sky experiment, preserving its raw provenance. First require layout
control <=1.10 original. If it fails, stop without fixed-source execution.
Otherwise require fixed-source pipeline time <=0.80 BOTH original and layout.
Failure stops the method, no spelling/size sweep. If it passes, fresh original
and layout controls must satisfy <=5% drift and the same fixed-source gain.
Only then consider actual buffer ownership, image and whole-component GPU cost.
No compile-only result proves frame rate or production readiness.

Use the existing hidden6GiB/120s/4GiB-free/256MiB owned Job for each serialized
child. Official Dawn0.6.2 D3D12, currentbedb capture/currentSolar7955 and pinned
Node58e74bf0 stay unchanged. No security, clock or counter-policy changes.

## Terminal Result: Rejected

Actual layout control child8660:24,777.4744ms pipeline /25.346s owned wall,
0.98256x reused original25,217.2625ms. Its first<=1.10 gate passes.
Actual fixed-array child27812:35,903.3996ms pipeline /47.143s owned wall,
1.42376x original and1.44903x layout. Both required<=0.80 gates FAIL.
Both children exited0, no diagnostics/errors/fallback/cleanup failure. No
after-controls, buffer allocation, native images or cost matrix were run.
No production activation, FPS or driver-cause claim follows. Stop this method;
do not sweep capacity/source spelling. The original logical-length hazards
remain unresolved, not waived because compilation itself succeeded.

Raw retained logs/owned guards/hash manifest are in
`docs/evidence/relief-fixed-storage-20261107/`. The before arm is the original
Sky log with unchanged bytes/mode/child29288, explicitly reused rather than
presented as a fresh third measurement. Source/Naga and retained-evidence tests:
`tests/relief-fixed-storage*.test.mjs`. Original goal stays active.
