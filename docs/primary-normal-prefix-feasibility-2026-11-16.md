# Canonical Normal-Domain Prefix Proposal

## Why Not Remove The Angle Guard

The official WGSL2026-11-06 accuracy table specifies atan2's f32 allowance for
finite normal numerator values, and the builtin description notes unbounded
error on subnormal numerators. Positive denominator alone does not expand that
accuracy domain. Therefore the zero-inclusive canonical interval cannot simply
be admitted with an arbitrary epsilon. See [WGSL accuracy](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy)
and [atan2](https://www.w3.org/TR/2026/CRD-WGSL-20261106/#atan2-builtin).
The existing finite-parent quotient policy is a DIFFERENT source graph; it is
not reused here as a claim of unchanged canonical equivalence.

## Proposal And Authority

`engine/world/parent-normal-prefix-proposal.mjs` uses existing canonical virtual
ray intervals at t0. It validates the ORIGINAL ordered t0/t1 before creating
that singleton. Initial raw X/Y signs and positive Z must be supported. For
components directed toward zero it estimates distance to the nearest axis
crossing from the at-start bounds, then proposes the midpoint, clamped to t1.
Invalid/no-crossing/unsplittable domains remain unknown.

This geometric proposal is NOT an enclosure, an error bound or skip authority.
It returns immutable snapshots with clearanceCertified/gpuCertified=false.
The existing composed canonical field model must separately evaluate the whole
proposed interval. Normalization/rounding/support failures can still reject it.
No atan2 substitution, field mixing, opacity elision, root tolerance, sample
budget or shader/default/runtime registration changes.

## CPU Result On Existing GPU Rays

`tools/primary-normal-prefix-feasibility.mjs` authenticates the SAME19 captured
primary-exhaustion rays and earlier conservative-first-step GPU archive. One
proposal and one canonical composed-field query per ray now yield19positive
CPU bounds, versus no useful whole-shell prefix in the earlier8-query model.
All proposed spans59.820915..333.704060m exceed the archived conservative
reach~29.594m, by2.021..11.276x. The comparison is NOT actual overrelaxed
marcher progress, saved iteration count, field GPU certification or net FPS.

Field lower bounds remain at least60.7908897m. Each field query visits230..302
height-envelope nodes, so cost is NOT negligible merely because there is one
query. The analyzer also replays152old field queries for input/control checks:
prefixQueries19, baselineReplayQueries152, totalFieldQueries171, plus19proposal
coordinate evaluations. Default finite-angle/finite-parent/elision policies
remain false; full canonical height mixing is retained.

## Verification And Next Gate

13focused CPU/evidence tests pass, including original endpoint validation,
F32 input domains, clamps, frozen snapshots, actual archive replay and the
original camera/shell Naga check. No new GPU, network or browser execution.
Independent worker review found no false-clear path and prompted explicit
accounting of analyzer control queries. Example, fresh output only:

```text
node tools/primary-normal-prefix-feasibility.mjs <fresh-report.json>
```

Evidence `docs/evidence/primary-normal-prefix-feasibility-20261116-v2.zip`:
6286bytes, SHA-256
`f50982f9c033b20d63f06f7219257ecc89d7a4ddfe3b46db56c0a1445f5dd721`.
It retains the fully accounted CPU report and producer/tool snapshots; existing
input archives remain authenticated dependencies. Initial untracked draft
omitted total control-query accounting and is not the staged evidence.

Next: evaluate these NEW canonical domains with the existing split GPU field
implementation, preserving UNKNOWN fallback, then measure real consumer cost
against the scalar route. Do not duplicate interval primitives, repeat the
old camera corpus on GPU or activate a prepass from CPU positivity alone.
