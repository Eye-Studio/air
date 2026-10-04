# Volume-Weighted Solid Quadrature

Checkpoint2026-10-05. This is a CPU numerical extension and geometry authoring
contract, not an enabled GPU solver, a calibrated wetting model or pour acceptance.
Previous goal turn PROGRESS integrated frozen GPU rigid boundary pose. That pose
does not solve the mismatch between a3mm wall and8mm equal-volume fluid samples.

## Energy And Exact Derivative

`engine/water/surface-energy-boundary-reference.mjs` accepts optional separate
`volumesF` and `volumesB` scalar arrays in cubic meters, exact active counts.
No volume or phase is hidden in position.w. Double inputs stay double; GPU
packing is not implied. Values must be finite positive normal-f32-range or larger
double values with finite derived ratios. All finite-result checks remain active.
Omitting volumes preserves the original equal-volume oracle exactly.

Let V0=s^3, A0=pi*s^2/4, R_i=V_i/V0, h=3s. Density uses each neighbor's
actual volume: n_phase(i)=sum_phase(V_j*W_ij). Each sample's energy area is
A_i=A0*R_i, not A0*R_i^(2/3). The latter would create extra energy when splitting
a quadrature cell. This is volume integration of the existing energy density;
it is not proof that its calibrated area equals a real curved interface.

The existing four-interface contributions and soft positive g are unchanged.
E=sum_i A_i*[gamma_v(i)*g(1-nF-nB)+gamma_other(i)*g(n_other)].
Its symmetric pair force coefficient equals the prior coefficient multiplied
by R_i*R_j: A_i*V_j=A_j*V_i=A0*V0*R_i*R_j. Density-dependent soft weights
still differ per sample. Both fluid and solid reactions are the negative full
energy derivative. Central pairs preserve total force and torque; no force
clamp, mean subtraction or adhesion spring is introduced.

## Verification

`tests/water-weighted-boundary-energy.test.mjs` independently expresses scalar
energy in spacing units and differentiates every xyz of both phases, each
gamma individually. It checks net force/torque, unequal volumes, coincident
quadrature splitting, exact equal-volume compatibility and opaque padding,
invalid arrays and no input mutation.15combined weighted/original CPU tests pass.
These tests are not a GPU pipeline, pressure or physical contact-angle test.

Codex Euler independently checked12unequal-volume cases: maximum gradient
residual8.33e-13N, net force1.67e-19N and torque1.38e-21Nm. Review found
an inherited near-coincident denominator underflow; analytically cancelled
only the underflowed small-branch denominator and added Number.MIN_VALUE
separation regression. Existing equal-volume outputs remain exactly unchanged.

## Authored Glass Integration

Read `docs/glass-boundary-quadrature.md` for the disjoint cylindrical cells.
Default3mm glass uses631samples at8mm maximum cell extents; represented volume
relative error3.2338e-8.4mm uses2383samples,2mm18614,1.5mm49413, all below65536.
`tests/water-glass-weighted-energy.test.mjs` integrates a complete6cm-high
glass with the bounded512point CPU oracle, without trimming geometry. An
independent outer-cylinder-minus-cavity volume anchors integration. The ordinary
12cm glass exceeds the CPU all-pairs bound; do not silently raise that bound.

Default wall kernel-integral witness at(.0255,.055,0),h=.024:
8mm=.0114416901261,4mm=.0114441258373,2mm=.0119806310092,
1.5mm=.0120798927467.2mm differs from finest by less1%;8mm still differs
by over1%. This is empirical refinement, not a certified exact error bound
or a reason to create49k GPU samples by default. Adaptive/support-aware
authoring and actual cost/accuracy gates remain necessary.
Cursor aafa2fc7 completed306.552s with three owned files/no violations.
Coordinator rejected f32-infinite maxStep, added complete geometry/energy
integration and refinement witnesses.23focused CPU tests pass.
Full1522JS tests pass in40.215s; browser build and Pro source assembly pass.
No new shader/native/GPU execution or scene-performance acceptance in this turn.

## Next GPU Contract

Volumes must stay separate from geometry padding and survive rigid pose
unchanged. Current indexed force owner already exposes eight storage bindings;
blindly adding a ninth exceeds the guaranteed WebGPU storage-buffer limit.
Design per-entry layouts or an explicitly reviewed shared packed allocation
and update browser/native hosts together. Do not smuggle weights into w or
silently alter equal-volume paths. Keep count/prefix/tail/normal-range guards,
whole-root rollback, diagnostic-vs-published reactions and fence lifetimes.

Required remaining gates: real geometry volume/partition and refinement,
volume-weighted shared WGSL/RHI and actual GPU oracle, pressure/solid density,
transactional rigid-body force/torque, equilibrium calibration, film and puddle
volume, visible real pouring and matched CPU/GPU cost. Full original goal remains
open; this numerical milestone must not be deployed as completed water.
