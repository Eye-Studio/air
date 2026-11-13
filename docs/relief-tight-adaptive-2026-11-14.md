# Adaptive split GPU consumer: no useful whole-ray exclusions

Reused existing wavefront scheduler and split full-mix finite-point/finite-parent
consumer with tight weights. Explicit diagnostic budget32 (range1..128) requires
all candidate flags; malformed/unscoped budget rejects before GPU/output creation.
Default diagnostic budget remains8. Exhaustion remains UNKNOWN, never MISS.

Owned RTX3060Ti/D3D12 child26780 exit0/19.054s, no GPU errors.273recorded Sun
rays,8batches/8736queries, every ray reaches32query budget.0complete clear,
273unknown. Some positive subintervals exist but do not cover complete rays.
Summed batch timestamps5.89824ms, excluding host readback/scheduling. There is
NO useful whole-ray admission here and no full-scene speed acceptance.
Do not increase budgets blindly or promote component1884/2188counts as rays.

Raw evidence: evidence/relief-tight-adaptive-20261114/gpu.zip contains8inputs,
outputs/tickets/timestamps, initial rays/final partitions,4modules/report/owner.
Replay re-runs scheduler transitions, validates each result's channel states,
complete partition adjacency, exact exhausted classifications and timestamps.
Domains are the recorded finite intervals, not universal unbounded requests.

Correction: actual GPU radial stage ALREADY uses airIvAffineVertical. The
component-only hypothesis was false. Identical-ticket attribution now shows
altitude width differs little but parent height width differs substantially:
tight-adaptive-attribution-2026-11-14.md. No unchanged GPU retry or default/
deployment change follows this result.
