# Missing Terrain Tile: Bounded Demand Diagnostic

Exactly one changed diagnostic attempted tile 9 of the retained 4x4 partition.
Source, view, seed and budgets remained identical: 15625 field calls, 2048
triangles, eight rounds. Existing diagnosticLimit=16 exposed partial-round
triangles; wrappers retained last64/largest16 existing samples. No added field
queries or retries. Authority is the committed partition receipt, SHA256
281cb48063cf196308020c5332b266b3145b1bdc9754afd47cfd5399efc08c88.

Result: sample-call exhaustion at 15625. Completed-round deltas remain
1107 / 1542 / 3410 / 5593, followed by 3973 calls whose precise refinement or
partial-training phase is not exposed. Sixteen diagnostics belong to round4.
Their residuals must be compared to the 0.8 training fraction of each local
limit, not just the final limit. Largest absolute field records may be radial
vertex iterates, not maximum triangle interpolation errors.

Recorded vertices lie inside point/fine supports. Last64 samples have
actorWeight=1 and actorMask=0. Thus these observations do not establish a
support-edge discontinuity or radial convergence failure. They instead locate
continued work inside the detailed actor source. This is not a certificate
that every point of the tile has the same source weights.

Implementation: tools/partitioned-terrain-demand.mjs; five diagnostic tests and
six partition preparation tests pass. Raw observation:
docs/evidence/partitioned-terrain-demand-20261116.json. Tests extract the pinned
fixture and use synthetic callbacks; they do not repeat the actual tile run.

No runtime admission, complete coverage, adjacent seams, continuous error,
first-root, GPU, physics or FPS acceptance follows. Next inspect source-cell
alignment/error bounds in the proven interior, not increased budgets or seed
sweeps. The original composed field remains authoritative everywhere.
