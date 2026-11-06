# Actual WGSL Point Coordinates

## Implementation

This follows docs/relief-point-coordinate-envelope-2026-11-07.md. The previous
turn made concrete tools/evidence progress; this continuation executes the
next GPU observation rather than repeating that CPU-only result.

tools/relief-segment-observer-stage.mjs now accepts an explicit
{coordinates:true} option. Its default entry, manifest and byte layout remain
unchanged. The optional output is a 32-byte structure: vec4(position,field)
followed by vec4(pointHeightCoordinate(actorFrame,position),0,0). The frame is
read through the canonical globalReliefPointFrameAt function. All 23 retained
field/frame/coordinate functions remain byte-identical, with the same audited
closure SHA. No production shader mathematics, settings or registrations change.

The existing tools/relief-segment-observer-dawn.mjs runner handles both layouts.
It additionally gates field-support violations, coordinate/position escapes,
changed-input sensitivity and omission/tail controls. It derives the actual
actor frame from the captured GPU resource, not a separate approximated frame.
tools/relief-point-coordinate-observer-cases.mjs validates the raw eight-lane
records, checks position boxes and rounded projection envelopes, and explicitly
counts unsupported cases separately from escapes. Diagnostics remain bounded
to eight records; coordinate-cell and position-world errors are not summed.

native/tools/profile-dawn-sky.ps1 -ObserverCoordinates is accepted only with
-Standalone -ReliefSegmentObserver plus the existing exact RootQueries gate.
The existing hidden owned process retains 6GiB aggregate memory, 120s wall and
256MiB polled output caps, with job-owned descendant cleanup. It does not invoke
Nsight or require GPU performance-counter access for this standalone run.

## Actual Result

One owned child, PID11312, ran and exited0 in18.083s, with no wrapper failure,
cleanup errors or GPU errors. Hardware: NVIDIA RTX3060Ti, Dawn0.6.2 D3D12,
driver32.0.16.2114. No power, clock, security, driver or counter settings changed.
No browser or extra application windows were opened.

| Observation | Result |
| --- | ---: |
| Original selected points | 5334 |
| Supported coordinate envelopes / unresolved | 5334 / 0 |
| Escaped position scalar lanes / coordinate scalar lanes | 0 / 0 |
| Changed-origin selected points | 5334 |
| Changed-origin supported / unresolved | 5334 / 0 |
| Changed-origin escaped position / coordinate lanes | 0 / 0 |
| Changed field records / coordinate records | 5334 / 5334 |
| Numerical field-support violations / unsafe clear samples | 0 / 0 |
| Position+field records changed from old observer | 0 |

Normal position/field vec4 records are bit-identical to the earlier observer;
adding the coordinate output did not change those captured values. Four tail
records remain poison in normal/changed outputs. The omitted dispatch leaves
the entire result poisoned. Coordinate padding lanes are exactly zero.

The widest point envelope is6.306640625cells (changed input6.3056640625cells).
This does not override the preceding whole-segment result:15of1136whole leaves
remain unresolved at angular accuracy-domain crossings. Selected point success
is NOT an all-points or arbitrary-reassociation proof, field clearance, image
validation, native/Metal parity, performance improvement or goal completion.
Pipeline creation118.572ms is recorded context, not a cold compile benchmark
or scene timing; most wall time includes CPU envelope checks. No FPS measured.

## Evidence And Next Gate

docs/evidence/relief-point-coordinate-observer-20261107 retains report/guard and
seven lossless artifacts. The source stage SHA is
04cd14906443279682c4d013429df3403fd8677dddba8f4cbc15b187646cea68.
Actor frame SHA is
2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22.
The ordinary field closure remains
8546ba9e9606ea1576ca4c37878505cb4730b6f8e82b69498017f63f7077ca34
for the retained published source. All rejection/portable/mapping/field/
performance acceptance flags remain false.

Reproduce using the preceding observer's pinned Capture, OriginalCapture,
RayDump, DawnModule and RootQueries inputs, a FRESH OutputDirectory and:

```text
native/tools/profile-dawn-sky.ps1 -Standalone -ReliefSegmentObserver -ObserverCoordinates ...
```

Next compose rounded interpolation, blend/mask and geographic source support,
preserving correlated radial altitude. Unsupported angular cases need fallback,
not clipping or empirical epsilon. Only then admit an amortized GPU hierarchy
through exact-root/image and ALL-pass cost gates. No per-ray CPU probe belongs
in the game. This tools-only checkpoint is not a production deployment.

Verification:76focused regression tests pass/0skip, plus6independent retained-byte
tests pass/0skip. Separate compressed logs are retained with the evidence.
The retained tests pin all seven raw artifacts, derive frame bytes from the
complete field, compare both old vec4readbacks, reproduce both coordinate
analyses, and reject rehashed semantic mutations (wrong coordinates, no-change,
padding, poison tails, omitted dispatch and forged acceptance flags). Replaying
the same envelope helper is consistency evidence, not an independent proof of
the envelope mathematics. The preceding exact-dyadic/rational tests remain the
separate arithmetic checks. Ordinary pass assembly succeeds; no broad-suite
green claim replaces the previously documented34historical audit-pin failures.
One reused Codex specialist authored the analyzer/unit tests and independent
retained checks; coordinator owns stage/runner/guard integration and actual GPU
acceptance. Cursor's paid-executor breaker was not retried.
