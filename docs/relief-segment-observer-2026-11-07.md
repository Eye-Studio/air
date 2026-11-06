# WGSL Segment Observer

## Method

This is the next gate after docs/relief-segment-cover-2026-11-06.md, not an
accelerated renderer. tools/relief-segment-observer-stage.mjs selects the
canonical globalReliefField closure from the captured Solar module. All23
retained functions remain byte-identical, including point/ERP interpolation,
frame projection, coordinate math and parent elision. Namespace/layout/closure
pins fail closed; normal factories and game settings are unchanged.

The new diagnostic entry accepts32B origin/parameter/direction/padding records
at group3/binding0 and writes16B actual WGSL position+field at binding4. It
computes ro+rd*t on GPU. It does not receive CPU positions or interval answers.
The min(input/output lengths) guard protects partial workgroups and four extra
poison output records. Original scene resources remain readonly.

tools/relief-segment-observer-cases.mjs selects endpoints, quarter points and
midpoints from every queried leaf of all12retained rays. Parameters are F32,
adjusted inward to representable values inside the corresponding interval.
Unqueried budget leaves are NOT sampled or relabelled clear. Four additional
cases evaluate the captured positive-root parameters. This does not cover all
possible parameters or prove all blend seams have been explicitly sampled.

## Actual GPU Result

One bounded standalone Dawn0.6.2/D3D12 RTX3060Ti run completed exit0 in2.160s,
errors=[]/cleanupErrors=[]. No timestamps/Nsight/counter access or cost sweep.
Pipeline creation107.693ms is an observation, not a cold-cache or FPS benchmark.

| Observation | Result |
| --- | ---: |
| Selected GPU samples | 5334 |
| Samples escaping their F64 leaf field bounds | 0 |
| Samples in numerically-clear leaves | 610 |
| Clear samples at/below canonical tolerance | 0 |
| Smallest observed clear field-minus-tolerance | 0.159930419921875m |
| Largest component position difference from F64 ro+rd*t | 0.011415138840675354m |
| Largest GPU field difference from numerical model at actual GPU position | 0.007246426504025294m |

The numerical-model comparison reconstructs the SAME owned logical field and
camera/body frame. It does not compare the GPU field at one position with the
CPU field at a different rounded position. Both error observations are selected
samples, not a worst-case envelope or a proposed fixed margin.

Changing only each input origin-Y by16m changes all5334field words. All changed
outputs stay finite and retain the poison tail. Omitting the dispatch leaves
every output word poisoned. The normal tail also remains untouched. These
controls demonstrate live field/input consumption rather than stale readback.

At captured hit-root parameters9874/4988/3881/10296, observed fields are
0.018157958984375/0.04083251953125/0.033233642578125/0.027069091796875m, all within
the canonical0.05m tolerance. The observer evaluates fixed captured roots; it
does not recompute roots, establish arbitrary no-false-rejection behavior or
close the ordinary image/FPS/platform gates.

## Error Contract And Next Gate

Selected-sample containment passes. Portable rejection and performance remain
UNACCEPTED. In particular, the preceding numerical cover's3.2mm smallest bound
margin cannot be promoted using the observed7.25mm field difference as a
universal error allowance.

The dated [WGSL accuracy contract](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy)
allows different error limits per operation: f32 add/subtract/multiply are
correctly rounded, while atan2 permits4096ULP under its stated normal/range
conditions, and cos has an absolute-error limit2^-11 in[-pi,pi]. Thus a measured
error on this adapter is not the portable built-in contract. These specification
limits are context, not proof that current source-support intervals include
their effects. No compiler precision/validation setting was weakened.

Next derive conservative position/coordinate support under an explicit rounded
operation contract, including built-in domains, interpolation and source/blend
transitions. Expand source support, not merely a final arbitrary height epsilon;
then re-evaluate coverage and actual GPU containment. After that, an amortized
shared GPU hierarchy/owner still needs ALL-pass cost/root/image acceptance.
Do not add CPU per-ray source queries to the game or change terrain/sample/step
budgets. No ordinary source activation or deployment occurred.

## Evidence And Reproduction

docs/evidence/relief-segment-observer-20261107 retains report/guard and seven
lossless artifacts: packed inputs, selected-case metadata, exact stage/layouts,
normal readback, changed inputs/readback and omission readback. Raw field data
and the earlier numerical cohort are reused, not duplicated.

Stage SHAebe383ba16095f801e3d5fa6c7cf8b4015a7415d2bdeee58b7a9123886367e04;
input SHAdd2c40ee6d365e9ac4e7e43c0e0a27d357f530388754a72e1b8f22e267a47370;
normal SHA8888c264cdab8a5b09ccc3a40db0d3f354fa851790483182e27024c735526ceb.
The CLI verifies both captured scenes, the original Solar-input record file,
pinned selected queries and the fixed numerical cohort before GPU execution.

Run native/tools/profile-dawn-sky.ps1 -Standalone -ReliefSegmentObserver
-RootQueries <pinned queries.bin> with the existing mandatory Capture,
OriginalCapture, RayDump, isolated DawnModule and fresh OutputDirectory.
Other diagnostic/profiler combinations reject; default routes are unchanged.
Owned child15692 is terminal. No extra windows, browser, security, clock,
driver, TDR or counter settings changed. Cursor paid-executor breaker remains;
one Codex specialist authored the closure factory and independent readback tests.
40focused/433expanded CPU tests pass,0fail/0skip; tests.log.gz retains the final
run. The independent readback checks reconstruct the pinned logical field and
frame, verify all selected cases/packed lanes/controls, recompute observed errors
and reject rehashed semantic mutants. Ordinary pass assembly also succeeds;
neither CPU tests nor assembly establish full-scene or native/Metal acceptance.
