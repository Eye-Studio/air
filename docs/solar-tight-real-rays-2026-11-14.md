# Tight weights on recorded atmosphere rays

Existing full-RHI evidence already compares the finite-angle source:
finite-angles-rhi-result-2026-11-12.md reports144display/144HDRexact pairs,
but worse cost (ground6.29->8.26ms, Sun0horizon89.06->94.63ms).
Do NOT repeat unchanged or ship finite-angle helpers alone. These frozen
images qualify that experiment, not current full-scene performance.

Reused273actual recorded atmosphere rays and the ordered bounded classifier.
Original changed-source model:13363traversal queries/6804verified positive
leaves. Tight weights:5907queries/3077leaves, max26perray. All273source
partitions remain clear, negative/contact controls remain distinct. Every clear
partition has checked endpoints/adjacency and each positive leaf is re-queried.
This is CPU-model work reduction, NOT GPU timing/FPS.

Original corpus clipped source rays before their1e12m requested maximum.
New encloseShell option derives each finite segment from canonicalShellInterval
using actual frame and field maximum. All273domains bounded, none uncertain:
5905queries/3076verified leaves, same classifications. Uncertain or beyond1e7
endpoints are reported separately, never counted source clear. The operation
model is not universal compiler or complete source certification.

Evidence: evidence/solar-tight-real-rays-20261114/cpu.zip, both reports and
executed tool. Replay re-derives classifications/counts. No renderer source,
defaults, new GPU execution or deployment changed. Next a materially different
GPU exclusion consumer and paired full-frame acceptance, not an unchanged
finite-angle cost run. Keep changed-source policies explicit.
