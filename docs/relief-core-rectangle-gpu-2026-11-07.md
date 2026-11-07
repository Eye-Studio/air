# GPU Source Rectangle Union

## Method And Contracts

`tools/relief-core-rectangle-stage.mjs` extends the shared source-bound lookup
from points to whole closed source rectangles. Four exact-comparison binary
searches over row0/column0 edges find the intersecting cell rectangle. Only its
cells are gathered; adjacency, queried boundary coverage, finite ordered values,
status/padding and normal arithmetic are checked. No full512-cell scan per
ordinary query, floating index inversion or geometry margin. Both cells on an
exact shared face are included. Shape alone is a compile key; source bounds,
heights, camera and radial values are not baked into WGSL.

Host invariant remains explicit: a complete immutable ordered regular row-major
grid with valid closed-cell height enclosures. This comes from the owned source
cover/export, not from binary search. Corrupt arbitrary unordered uploads are
not certified by local membership checks. Finite canonical-parent support is
independently required: source-core unit weight alone cannot prove it.

Group0 bindings: readonly32B cells, readonly64B world-domain records,
write32B results. Inputs retain position/status, coordinate ranges and radial
ranges from the preceding actual GPU world-domain run, not observed scalar
coordinates or CPU per-ray bounds. Results: heightlo/hi, gathered cell count,
status; fieldlo/hi and two zero pads. Subtraction rounds one F32 step outward;
tiny/unsupported values fall back to all zeros. Count excludes binary-search
and validation reads, and is NOT total GPU work or a performance measurement.

## Hardware Evidence

Guarded Dawn0.6.2/D3D12 RTX3060Ti, driver32.0.16.2114. Owned child2288 terminal,
exit0/2.0204191s; GPU/device/wrapper cleanup errors0. Existing6GiB/120s/256MiB
guards, no counter/clock/security/TDR changes. Pipeline creation264.5628ms host
wall time, not GPU/cold compile/FPS evidence.

2304records =2292preceding actual world-domain records+12boundary/invalid
controls.2133accepted =2128actual+5boundary;171fallback.96multicell accepted,
3085gathered cells total. Actual records alone:2563gathered,93multicell,
max24cells. The whole-root boundary control gathers512. Repeat exact; source
heights+128 changes both field lanes for every2133accepted records while count
and membership stay unchanged. Invalid heights and outside source domains all
fall back; omitted dispatch and all tails retain poison. CPU exhaustive-cell
oracle independently checks exact union/count and bounded subtraction.

`tools/probe-relief-core-rectangle.mjs` composes actual GPU source fields with
the preceding GPU radial/projection and retained CPU finite-parent gate.
Normal1054/1140terrain rows supported;21positive intervals,0positive rootpoints
or root-containing intervals. Per group5029/5334observations supported, all
radial/height/field/unit-weight violations0. Canonical12ray4192loop4204event
replay:1066positive events,0outside/unsafe/field escapes. Same coverage as before.
Changed-Y16 original-root-parameter points remain controls, not changed roots.

Evidence `docs/evidence/relief-core-rectangle-gpu-20261107/`:12GPU artifacts,
guard and field receipts, raw report SHA256
`c176b28d2356b64d9ac63bdfbe7cee728f6ce1859eb35e4b293b8879034b25a2`.
Guard diagnostic retains generic `relief-core-grid`; actual report explicitly
records rectangleMode and the executed extended stage.

## Reproduction And Limits

`node --test --test-concurrency=1 tests/relief-core-rectangle-readback.test.mjs`
replays retained data, controls, regenerated WGSL and composed field evidence.
Hardware uses existing `native/tools/profile-dawn-sky.ps1` with
`-Standalone -ReliefCoreGrid -CoreRectangle`, pinned fixtures documented in
docs/relief-core-grid-gpu-2026-11-07.md and fresh output directory.

Shared observation/step/gate logic now lives in
`tools/relief-domain-field-evidence.mjs`; the prior radial probe consumes it and
still reproduces its complete old retained report. Sparse/duplicate/missing
owners, manually toggled decisions and all-unresolved false greens are tested.
Independent review caught missing accepted-input position/radial padding checks
in the readback analyzer; fixed with NaN/reversed-box/pad/subnormal mutants.
Final independent three-file integration review found no further issues.
Combined38focused/related tests passed,0failed/0skipped, serialized. Existing
Pro-pass assembly succeeds; this is not a full npm/native/Metal/visual check.

This is a conditional GPU source-field consumer, NOT live world traversal,
accepted skipping, first-root/image parity or a frame-time improvement. CPU
finite-parent gate and previous-stage readback remain QA dependencies. No game
shader/default, image quality, terrain detail, iteration budget or production
deployment changed. Next bind real frame/source generations and amortize domain
decisions in canonical traversal; require full-component A/B/A cost and exact
first-root/image gates before activation, including compile/startup budgets.
