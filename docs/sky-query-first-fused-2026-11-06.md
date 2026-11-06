# First Sky Producer/Root Fusion: Cost Rejected

## Question And Implementation

The generic first-root kernel loses the caller's syntactic uniform-origin and
Sun-direction provenance by loading a32-byte request from storage. Previous
typed-origin and request-layout experiments failed. This different experiment
removes the materialization boundary: one invocation directly computes the two
canonical roots instead of writing requests for a later root dispatch.

tools/sky-query-first-fused-candidate.mjs derives the complete entry from
buildSkyBodyQueryGather, with an exact source-contract guard. It substitutes
only request capacity with result capacity and the two request writes with
intersectGravityBody at the original expressions. View origin retains one bias;
camera/Sun origin retains two; Sun normalization and all eligibility/pixel/
viewport guards remain. Results are written before readiness. All retained
root/helper functions must remain byte-identical to the captured source.
The module binds only group3 b1results/b2ready/b3admission; records remain read-only.

This is QA-only, not another ordinary renderer option. The run graph is:
first-fused -> volume-gather -> generic-volume-root -> unchanged-color.
It removes one pass and the first request-buffer roundtrip. The diagnostic
records its direct first pass on the SAME encoder before volume production;
it does not forge the generic batch owner's root-completion certificate.
The first batch buffers are retired only after submitted work completes.
An ordinary host integration would require an actual fused-result owner contract;
none was added for a cost-rejected candidate.

## Actual Run

One uninstrumented standalone Dawn/D3D12 run on RTX3060Ti,
.air-agents/sky-first-fused-20261106, completed exit0 in26.109s under the atomic
Job guard. No validation/uncaptured errors/device loss/cleanup errors. Nsight
was NOT launched. Source/capture/input pins match sky-query-compaction-2026-11-06.md.
Generated stages/layouts, report and14raw artifacts are retained losslessly at
docs/evidence/sky-query-first-fused-20261106 (~358KB compressed).

All262144color words match the canonical reference, including inactive poison.
Full131072-entry first-root and readiness buffers match the separate generic
root path bitwise, not only the final colors. Omitted first-stage writes leave
all roots poisoned/readiness zero and all colors poisoned. Wrong volume-ready
generation leaves first roots unchanged but poisons all colors.
Color SHA02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d.

Important coverage limit: these5087eligible sky records have ZERO positive first
roots, as expected for this fixture. Independent source/poison checks do not
turn an all-miss fixture into general positive-intersection coverage. No extra
positive-root GPU run was made to rescue a candidate that already failed cost.
verifySkyFirstFusedReadback independently checks extents/hashes, full roots/
readiness identity, current generation, inactive tails and both controls.
Independent review added rehashed semantic mutants: missing request-direction
and unused-request checks initially failed two tests; the verifier now checks
leaf direction bits against pinned AIRRAY and untouched inactive bytes/padding.
49focused tests pass/0fail/0skip: source contracts, modes, guard and25retained
readback tests. This is not a full application build or browser acceptance.
Expanded200test suite (including earlier compact/layout/color/owner/lifetime
contracts) passes0fail/0skip. Ordinary pass assembly succeeds; assembly is not
GPU pipeline, image or FPS acceptance. Focused test log is retained as tests.log.gz.

## Cost Gate

Ten discarded warmup rounds followed by ten measured rounds rotate and reverse
three variant orders in one process/device. Every round checks full color identity.
ALL-pass timestamps, not just the fused kernel:

| Graph | Passes | Median ms | Range ms |
| --- | ---: | ---: | ---: |
| Canonical direct sky | 1 | 1.114112 | 1.114112..1.114112 |
| Separate first gather/root | 5 | 1.572864 | 1.572864..1.638400 |
| Fused first gather/root | 4 | 1.572864 | 1.572864..1.638400 |

No measured improvement over the split path;41.18%slower than the reference.
The predeclared5%cost improvement against the canonical reference does NOT pass.
Timestamp granularity is visible; no fine-grained time differences or controlled
foreground/browser FPS are inferred. This does not prove a memory, occupancy or
register cause. It rejects this concrete materialization-boundary hypothesis.

Observed pipeline creation: fusedFirst5403.126ms, genericRoot1523.129ms,
volume17.867ms, color78.840ms, reference9803.861ms. Fused working-kernel total
7022.962ms is28.37%below reference compilation, but does not satisfy execution
cost. These are observed same-process compilations, not universal/cold startup.
No optimized-math/validation/security/counter/driver policy changed.

## Reproduction And Next

native/tools/profile-dawn-sky.ps1 now accepts -Standalone -FirstFused. Mandatory
inputs stay Capture/OriginalCapture/RayDump/DawnModule/fresh OutputDirectory.
Standalone mode launches only Node with the QA script; it does not require
Nsight installation. The legacy profilerExit report field is the child exit
code; runMode explicitly says standalone-dawn-qa. Optional --first-fused runner
mode compiles only the working comparisons and required controls; default
compact/layout diagnostics retain their original graph and source selection.

Do not repeat producer/root fusion, typed origins, packing, Sun deduplication or
compaction unchanged. Request materialization removal did not yield a useful
component win. Generated-code/pipeline attribution and the terrain traversal
itself remain the next avenues, not another unmeasured scheduling rewrite.
Ordinary full Solar, full image/FPS, native/Metal parity and all other original
goal gates remain open. No production activation or deployment.
