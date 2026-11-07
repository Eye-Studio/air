# Filled-disc DOF candidate

Successor to the binned shape rejection in
`dof-final-chain-and-shape-2026-11-07.md`. This is an explicit QA candidate,
not a default/public change or completed three-method bokeh/native/XR feature.

## Shared Method

`shaders/webgpu/ray-dof-disc-gather.js` exports the same7bindings/16B frame
contract as the owner gather. It reconstructs a filled lattice disc rather
than sparse aperture proposals. Each source's stored near/far radius determines
its own admission and normalization BEFORE color mixing. CoC remains full-pixel
units; the half-resolution lattice uses `floor(radius*radius/4)` in0..256.
The baked257entry table counts exactly the admitted integer offsets. No per-tap
square roots, stochastic holes, global transport rays or recursive shader body.

Maximum-radius mips bound the local search (at most33x33 offsets,797 admitted
at radius32). A local textureGather seeds conservative support without radius
interpolation. Source RGB/coverage and radius use exact textureLoad, including
non-power-of-two views. Sampler use does not mix colors under another radius.

Browser `?layeredDof=disc` selects this factory through the existing demand-only
owner and source-corrected HDR seam. `?layeredDof=1` stays binned. No query stays
ordinary/default Off. `getLayeredDofStatus().kernel` exposes the actual choice.
Native assembly exports `dof_disc_gather.wgsl`; Naga validates it but there is
no native runtime dispatch activation. No duplicated shader implementation.

## Executed Evidence

Exact source SHA `9cb0e1aa23ab8970438e47675510cad92b40462f794eeb982c5720252230d10d`.
All GPU jobs were serialized under owned6GiB/120s/4GiB-free/256MiB-artifact guards;
all terminated normally with zero validation/device errors.

- `docs/evidence/dof-disc-impulse-20261107/`: unchanged21case/126frame energy,
  centroid and mixed-radius-width gates PASS. Largest energy error about.073%.
- Same raw frames pass the new12case shape gate: zero dark-core pixels; normalized
  L1 ~.171 atR8 and ~.0724 atR24. Thresholds remain.25L1/.05dark fraction.
- `docs/evidence/dof-disc-image-20261107/`: full layered fixture now shows filled
  highlight discs, not lobes. All3selectors, faint coverage and original alpha
  gates pass. This is a controlled HDR fixture, not an ordinary scene capture.
- `docs/evidence/dof-disc-owner-20261107/`: actual owner equals separately executed
  chain bytes, isolates odd63/65px eyes, retains inactive poison/fractional alpha,
  and retires Off/disposed targets to zero. Owner/plan sources unchanged.
- `docs/evidence/dof-disc-full-cost-20261107/`: source correction +owner +resolved
  optics execute at960x544 on nearest-resampled retained input. Six normal/repeat
  readback controls and three10frame timestamp batches. Median1.703936ms in all
  selectors; p952.031616/1.703936/1.703936ms, after discarding2warmups per mode.
- `docs/evidence/dof-binned-full-cost-20261107/`: same resized input, old binned
  full-chain medians about.39/.33/.52ms. Disc costs more; this is not a speedup.
  Neither tiny nor screen-sized controlled GPU timing is game FPS acceptance.

Observed source/final pipeline host times including diagnostics22.08/85.11ms;
gather owner stage53.70ms in the cost run. Driver caches may be warm; not portable
cold-compile guarantees. Raw timestamp copies and compressed packet archives
retain evidence; tests reproduce hardware arithmetic and bind shader/input hashes.

## Limits Before Admission

The three legacy selectors intentionally run ONE deterministic disc operator in
this candidate. There is no distinct Noise sampling/temporal behavior or three
newly implemented optical methods. UI/method policy must be resolved before
replacing ordinary choices; do not silently advertise them as different methods.

Borders extend edge texels, matching the old gather's constant-field policy.
This creates virtual sources: it is NOT finite-image clipped-energy/reference
parity. Source support is lattice-discrete, not exact continuous circle-cell
integration. Edge/phase/CoC-transition, varying-depth occlusion, hidden-background
quality, ordinary moving-game image/console/frame budgets, mobile and asymmetric
XR remain open. Do not activate by default or publish this as the final fix.

Final web build190.9s, `app.265753f95d.js`; offline Cargo/Naga pass. RHI225pass,
4skip; focused DOF93pass. Full Node cohort exit0; subsequently added receipt
tests also pass independently. No live browser/game visual acceptance this turn.
