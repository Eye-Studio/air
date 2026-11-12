# Canonical sampled Sun-ray feasibility: no complete clearance

The previous fixed2461-context result did not establish useful whole-ray
coverage. This changed workload replays273actual Sun requests retained from
the atmospheric horizon capture, with unchanged origins/directions/clipping.
It is a sampled workload, NOT all174572requests of the full frame.

Explicit opt-ins: `AIR_RELIEF_CANONICAL_GRAPH=1`, `AIR_RELIEF_WAVEFRONT=1`,
`AIR_RELIEF_CANONICAL_RAY_DIAGNOSTIC=1`, then `tools/relief-split-gpu.mjs`.
The diagnostic permits only8queries/ray, maxDepth32, minSpan0.25m. Fixed
canonical corpus and missing-camera tests still execute before adaptive work.
Only a complete partition of strictly positive known bounds may become clear;
negative, zero, straddling and exhausted leaves do not certify a hit or a miss.

Actual RTX3060Ti/D3D12 child25980 exited0/13.709s,11resources released/noerrors.
Four adaptive batches273/546/1092/273 produce2184queries, **0clear/273UNKNOWN**.
Raw GPU five-pass totals sum1.048576ms (quantized stage zeros retained).
This excludes upload/readback/host and would be added before fallback. Every
ray still needs canonical scalar fallback: do not activate this schedule.
No claim that increasing the budget would be worthwhile follows.

Independent replay in `tools/relief-canonical-rays-evidence.mjs` rebuilds rays,
packed F32-enclosing endpoints, tickets, phase/policy admission, exact scheduler
transitions and complete contiguous final partitions. Opaque policy1 rejects.
Raw archive234810bytes: `docs/evidence/relief-canonical-rays-20261112`, SHA256
`7a31e452088d741446dc67c64677f65972c1c67ee397156c4981cf8d8a39c519`.
The initial offline checker compared insertion-order leaves to the capture's
sorted detached snapshot; corrected to the same sorted order before exact
comparison. GPU data were not altered or rerun to fix that artifact check.

After capture, future runner checks were strengthened to explicitly reject
opaque adaptive rows and record depth/minSpan. Offline replay validates those
same conditions against the retained earlier bytes.10focused tests include
changed input/ticket, fabricated clearance, opaque policy and scheduler limits.

Outcome: OFF; not a full consumer integration, visibility proof, image/FPS or
deployment acceptance. The bounded schedule adds work without avoiding any
full-ray fallback on this cohort. Do not repeat unchanged or simply raise
budget. Next investigation must identify the domain/first unresolved segment
that prevents whole-ray admission, and/or use a cheaper canonical early-out.
