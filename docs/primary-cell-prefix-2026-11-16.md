# Source-Cell Prefix Feasibility

Decision: reject this fixed cell-pitch prefix prepass for the recorded cohort.
No renderer source, root cap, tolerance, quality or runtime setting changed.
This is not rejection of all spatial acceleration or a performance measurement.

## One Authored Prefix

`tools/primary-relief-prefix-probe.mjs` authenticates and reuses the19actual GPU
camera/shell records from primary-segment-feasibility-2026-11-16.md. There is no
new ray selection, span sweep or raised work budget. One CPU model query/ray
uses the smaller nominal actor/camera point-grid pitch:28.438681975m.

Pitch is R*min(1/abs(grid.w),abs(projection.y/grid.z)), evaluated from original
F32 metadata in both descriptors. This is NOT ray distance to a cell boundary,
not guaranteed one-cell containment and not minimum parent/fine-source pitch.
Correctness still depends on the actual queried segment enclosure, not pitch.
The same canonical CPU operation model reports all19prefixes strictly positive
(field lower bounds64.4149..64.7810m). This is NOT GPU whole-field certification.
The remaining roughly150..200km intervals are not declared clear or resolved.

## Existing Conservative Reach Control

A small GPU probe copies canonical root admission/shell/first-sample prefix and
rate adjustment, then returns abs(field)/rate clipped to trace-support reach.
Actual sampler/field/camera/shell helper bodies are unchanged. Anchors reject
source drift; the recorded full emitted WGSL and helper equality are replayed.
This is a separately compiled control, not instrumentation of a live full root;
different compilation context is not asserted bit-identical for every backend.

It deliberately EXCLUDES overrelaxation. The result is conservative first-step
reach, NOT the actual first attempted overrelaxed step, whole-root completion,
iteration savings or image timing. Supported fields/rates/starts are checked.

D3D12 child11668 exited0/3886.156ms, errors/diagnostics0. Whole-process duration
is not shader preparation time or steady GPU cost. The19conservative reaches
are29.594173..29.594246m, already greater than28.438682m. New CPU prefix bounds
also contain the GPU's starting field samples. Longer-than-baseline count0/19.
No cell-prefix bounds pass should be connected merely because its sign is known:
here it certifies LESS progress than the existing cheap scalar step.

## Evidence And Next Direction

Archive `docs/evidence/primary-prefix-20261116.zip`,17862bytes,
SHA256 `46dde331354198773e7d2766869fe9f5c2f3d009ed5cb2d25636474874541f6f`.
Actual inputs/outputs/source/process/report/tool are retained. Existing terrain
and ray archives provide authenticated source metadata without duplication.
Tests rebuild CPU bounds/pitch/source, check raw GPU controls, helper/rate body
identity and Naga; altered step/start/truncation/fabricated benefit reject.
Independent Codex review supports the cohort-specific rejection and the scope
distinctions above. No new paid Cursor worker (quota remains exhausted).

Do not tune prefix length until a number beats the baseline or rerun this case.
Next acceleration needs cheap bounds across MULTIPLE safe cells/regions and a
net-cost comparison with equivalent scalar progress, not another clear-only
microbenchmark. Any unqualified or unknown remainder retains scalar fallback.
Ordinary scene FPS, long NVIDIA startup and full platform goal remain open.
