# Current Dawn Pass Attribution Recovered

## What Changed

The missing-marker issue in nsight-dawn-sky-2026-11-06.md is now resolved for
this installed diagnostic package. PATH presence was insufficient. One existing
Microsoft-signed WinPixEventRuntime.dll was copied beside the isolated
webgpu0.6.2/dist/win32-x64/dawn.node; Windows module observations during live
target processes30188 and11804 confirm that exact adjacent DLL was loaded.
Node/system directories, global PATH, browser settings and driver/counter/
security/clock policy were not changed. No UI launch or new download this turn.

DLL SHA81adcfd8253c3489be720da7e30f16004dc9a1f02a8b418c6c3aef4993032e6d,
Microsoft Authenticode Valid. Original official package/version/source and
signature verification are in nsight-dawn-sky-2026-11-06.md. This is a local
diagnostic dependency, not a game asset, engine dependency or Chrome fix.

The adjacent-DLL capture recovered11named parent graph ranges. Object/pass
descriptor labels alone did not create nested ranges. tools/sky-query-color-dawn-qa.mjs
now wraps each compute pass with an explicit encoder debug group ONLY in the
opt-in --backend-labels mode. The normal QA path returns the original pass
directly, without new groups. The adapter forwards pipeline/bind-group/direct/
indirect dispatch calls; it closes the group after pass.end and on begin failure.
No shader/layout/source arithmetic or normal renderer path changed.

## Actual Evidence

| Capture | Duration Seconds | Trace Bytes | Trace SHA-256 |
| --- | ---: | ---: | --- |
| Adjacent DLL, parent groups | 39.593 | 18171973 | 6653906a9d8cf630859ebc69715653b2f968589d12a5f618ef48834ce4ba56b7 |
| Explicit pass groups | 33.185 | 17966778 | 9064c29f22d7a5a60b9a0d39ce632122b91758daaaea4d19ee93dd570f93ba56 |

Both owned captures completed exit0/cleanupErrors=[] under the atomicJob guard.
Existing100ms/12submits/start1/PC4096/unaltered-clock capture policy was retained.
The second regime export has49unique records:11parents and38children. It covers
the initial reference/split/fused/negative-control graphs plus warmup rounds0/1,
NOT the later ten measured rounds or a steady foreground game. Raw nested labels
repeat AirSkyQA by design; preserve them, do not silently merge parent/children.

All eight compiled WGSL sources equal the uninstrumented first-fusion run
byte-for-byte. Both new QA reports reference the SAME14raw artifact extents and
SHA values retained under docs/evidence/sky-query-first-fused-20261106. Independent
verifySkyFirstFusedReadback passes using those retained bytes:65536records/
5087sky, complete roots/readiness/color identity, inactive tails and2controls.
There are still0positive first roots; no general hit coverage is claimed.
The previous uninstrumented cost FAIL remains unchanged; this is not a speedup.

Small lossless reports, module observations, events and frame/regime exports:
docs/evidence/nsight-dawn-pass-ranges-20261106 (adjacent-/passes- prefixes).
Proprietary traces stay local under the similarly named .air-agents directories.
Tests reuse prior14raw readbacks instead of storing duplicate copies.

## What The Counters Say

Initial graph pass rows from the SECOND capture:

| Scope | SM Throughput % Peak | DRAM Throughput % Peak | L1TEX Long Scoreboard / Elapsed Cycle | No Instruction / Elapsed Cycle |
| --- | ---: | ---: | ---: | ---: |
| Reference/reference-color | 11.6427 | 13.5678 | 1.21842 | 0.784934 |
| Candidate/first-root | 8.86273 | 33.8309 | 6.88378 | 0.186144 |
| Candidate/volume-root | 5.1898 | 8.50683 | 1.86742 | 0.325393 |
| FirstFused/first-fused | 8.8401 | 35.8599 | 7.31161 | 0.337501 |

Exact counter IDs and all rows remain in raw exports. Scoreboard values are
sampled warps per elapsed cycle, NOT percentages, additive shader-time shares,
instruction counts, measured occupancy or register counts. Parent and child
ranges overlap; do not sum them. Different paths do different work, and this
short instrumented capture does not independently establish causality.
In particular, neither a bandwidth roof nor a register/spill bottleneck has
been demonstrated. The observation motivates examining dependent memory loads
and source-field access inside first-root rather than another request-packing
rewrite. SASS/source-PC association and an uninstrumented exact-image cost gate
are still required for a concrete optimization claim.

## Reproduction Guard

Use native/tools/profile-dawn-sky.ps1 with the existing pinned Capture,
OriginalCapture, RayDump, DawnModule and fresh OutputDirectory plus
-BackendLabels -FirstFused. This is Nsight instrumentation, not standalone FPS.
The launcher now fails closed for -BackendLabels unless the exact pinned signed
PIX runtime exists beside the resolved package's win32-x64 addon, and records
the preflight validation in its report. It does not install/copy dependencies.
The two actual captures above predate that preflight/report-only addition;
their separate live-module observations are the load evidence. A preflight
alone must NEVER be presented as proof that a target loaded the DLL.
The final preflight helper was also run directly against the existing signed
DLL without launching a child; preflight.json retains Valid/hash/path evidence
and explicitly runtimeLoadingVerified=false.

Tests cover scoped command forwarding/default identity/failure cleanup, actual
11->49record recovery, exact labels/units, real-module observations and all14
readbacks through both new reports. No ordinary browser/native/Metal FPS,
positive-hit or complete goal acceptance; no production activation/deployment.
34focused/220expanded Node tests pass,0fail/0skip. The expanded log is retained
as tests.log.gz. Independent read-only review found no additional semantic or
units issues. All four owned profiler/target process handles are absent.
