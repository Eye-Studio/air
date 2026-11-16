# Bounded source-field witnesses for recorded depth differences

One CPU diagnostic evaluated8 deterministic recorded pixels:4 largest shared
depth differences and4 first canonical-negative/candidate-hit transitions.
Each nonnegative depth was sampled at t-1,t,t+1 using the existing packed-field
F64 reference and mathematical pinhole ray reconstructed from recorded F32
camera words. This is NOT WGSL arithmetic equivalence or root truth.

36 source evaluations,0 solves,0 preparation/census/GPU runs. Historical mesh
ledger213599 plus this diagnostic36 =213635, below the original250000 cap.
No whole-mesh tests were repeated. Two selection/ray-model tests pass.

## Actual Witnesses

At the four largest shared-depth differences, canonical central residuals are
0.049272,0.049498,0.049661,0.049626m. Candidate central residuals are
-0.348227,+0.462915,+0.505937,+0.472366m. At the four transition pixels,
candidate central residuals are-0.400970,-0.601349,-0.121771,-0.118330m.
These are values of the CPU reference field, not measured GPU field values.

The captured `intersectGlobalReliefDistance` source explicitly accepts
`abs(f) <= max(0.05, abs(t)*1e-6)` at entry and each step. This agrees with the
observed residual scale, without proving CPU/GPU field equivalence. At
grazing incidence submeter field offsets can accompany tens of meters of
along-ray depth change. The observations do not excuse silhouette differences
or prove absence of an earlier root. No tolerance was relaxed.

Raw receipt: `docs/evidence/conforming-depth-field-witnesses-20261116.json`.
Implementation: `tools/conforming-depth-field-witnesses.mjs`.
Do not repeat these unchanged36 queries. Next inspect the canonical hit
termination and prior root-seed rejection evidence before proposing correction
or refinement. The original finite13+3 mesh evidence does not prove continuous
first-root equivalence, and the CPU ray model is not a GPU field witness.
