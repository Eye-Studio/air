# Solar upper-grid geometric prototype

`engine/world/solar-box-upper-grid.mjs` is an unregistered CPU/F64 component.
It projects supplied AABBs into a Sun-aligned grid, expands their cell rectangles
and records maximum Sun-axis depth. A receiver strictly above the stored upper
bound returns `clear-for-supplied-boxes`; every other case is UNKNOWN, never a
blocked/fractional-shadow classification. This differs from rejected regional
sampled-triangle/PCF shadow maps. Exact visibility remains the required fallback.

Inputs are snapshotted into a private grid. Allocation is capped at1M cells,
work at4M cell visits, boxes at100000, local coordinates at1000km and cell size
at least1mm. Invalid/sparse/nonfinite vectors, inverted boxes, projection overflow
and budgets reject; receivers outside the supported local/grid domain are UNKNOWN.
Arithmetic slack and cell expansion are numerical reserves, NOT an outward
interval proof. Both sourceCoverageCertified and gpuCertified remain false.

Four tests pass, covering2000 axis-aligned blocked-ray witnesses,100rotated
translated witnesses, positive clear cases, edges, mutation, sparse vectors and
allocation/work limits. Command: `node --test tests/solar-box-upper-grid.test.mjs`.
Independent read-only review found no concrete false-clear case in this scoped
model and identified sparse-vector admission; it was fixed with explicit dense
validation and a regression test. No GPU or performance measurements ran.

Required next work is a COMPLETE terrain upper-bound producer for the actual
coarse/fine/actor/camera field and supported world domain, followed by outward
GPU projection/query validation and full-RHI cost/image checks. Supplied boxes
are not proof that every terrain caster is enclosed. Do not wire this prototype
into atmosphere until those requirements hold; empty grid cells do not establish
whole-world absence. Existing real geometry/shadows/settings are unchanged.
