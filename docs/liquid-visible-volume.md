# Liquid Reconstruction Volume Gate

2026-10-03 diagnostic of the intended continuous trilinear field from actual
GPU nodes. This measures reconstructed body volume, not camera-visible pixels,
scalar mass integral, FP32 ray-root rounding, or physical fluid conservation.
It does not change rendering, surface threshold, particle forces or game scenes.
Full892 JS tests and build pass. The separate Cursor adaptive-volume review
timed out after601.054s without a report or edits; no paid retry was launched.
Thus independent review of that enclosure implementation remains outstanding.
The independent Codex algebra review completed; its two numerical findings
were fixed and covered by regression tests. No full water acceptance is claimed.

## Measurement

The volume of density>iso is bounded by adaptive cell subdivision. Trilinear
values are convex combinations of corners: a box entirely below/equal iso is
empty; a nonconstant box entirely above/equal iso is full up to zero-measure
boundary. An iso-equal constant plateau is empty. Ambiguous boxes contribute
their whole volume only to the upper bound until refined.

The largest-volume ambiguous box is refined first. Midpoint corner intervals
use TwoSum to choose directed rounding, keeping exact dyadic values exact.
Lengths use the renderer's split-f32 node lattice, with outward bounds for
differences/products and volume accumulation. Work/frontier/depth are bounded;
exhaustion reports unresolved lower/upper bounds and never returns an accepted
point estimate. This is an offline oracle, not a render-frame pass.

Independent analytic gates cover a plane cut, xy and xyz product level sets,
constant/equality fields, nonuniform split-f32 spacing, exhausted budgets and
malformed publication. The report requires successful full GPU reconstruction;
null values, incomplete node counters or failed status are rejected.

## Actual Pour

Input is the final483-particle480-step surface-energy pour from
docs/liquid-cohesion-step.md, reconstructed on1,048,338 GPU nodes at8mm pitch.
Target particle volume is.000247296m3. With absolute uncertainty1e-7m3:

- Reconstructed occupied volume lies in
  [.0000013121345106,.0000014121344405]m3.
- This is ONLY0.5306..0.5710percent of target volume. A near-conserved scalar
  kernel integral therefore does NOT establish a near-conserved rendered body.
- Converged after108158 subdivisions/frontier324089, with configured1m
  refinement/frontier caps. The default smaller frontier explicitly failed
  tolerance1e-9 rather than claiming convergence.
- The previous inspected GPU image remains failed appearance/performance
  acceptance. No browser/native game improvement is claimed by this diagnostic.

## Why Support Tuning Cannot Fix Isolated Drops

For normalized Poly6, peak=C*V/h^3 with C=315/(64*pi), particle volume V,
support h. An isolated iso body has radius h*sqrt(1-cbrt(iso/peak)), or is empty
when iso>=peak. Analytically maximizing occupied volume over all supports gives
maximum fraction315/(486*sqrt(3)*iso), achieved at
h=(2/3)*cbrt(C*V/iso). At iso.5 the maximum is.7484170156: even the best support
cannot represent the entire isolated particle volume. Our authored8mm volume /
16mm support has peak.195835, belowiso.5, and no isolated surface at all.

The independent algebra review confirmed the formula and exposed intermediate
overflow and near-threshold cancellation. Root-scaled arithmetic and log1p /
expm1 now preserve finite results and small nonzero drops; regression witnesses
cover these cases. These formulas are double-precision diagnostics, not GPU ABI.

A normalized radial kernel integrated over a continuum half-space gives density
.5 exactly on its planar boundary by symmetry. A lower global threshold moves
that boundary outward. Thus isolated-drop tuning cannot also preserve the planar
bulk interface: this is a representation conflict, not just a force setting.

Next implementation must separate physical density from mass-aware surface
geometry, including sparse drops and thin sheets. Merely increasing forces,
changing global support, or reducing one global threshold cannot satisfy the
bulk AND isolated-drop volume requirements. Validate geometric volume against
particle volume before accepting new images; preserve existing optical media
and contact semantics. Production sparse/adaptive representation remains open.

## Reproduce

```text
node --test tests/water-visible-volume.test.mjs
node native/tools/inspect-liquid-visible-volume.mjs .air-agents/glass-energy-growth-results.json .000247296 2e-7 .air-agents/glass-visible-volume-report.json
```

The default CLI budget resolves the2e-7 interval. For the tighter1e-7 interval,
call inspectVisibleVolumeResult with maxFrontier/maxRefinements both1000000.
