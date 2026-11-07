# Optical history and continuous aperture coverage

## Changes

`engine/render/dof-history.mjs` is a pure transactional per-view optical-history
guard. It snapshots f32-effective aperture/focus/FOV, packed tangent, mode and
view rectangle. Only actual real-frame queue submission commits state; generated
or discarded frames cannot advance it. Stable Off does not repeatedly cut.

Ordinary `rhi/webgpu.js` observes effective per-view settings before uniform
upload, including autofocus and compare overrides. An optical cut resets temporal
blend/motion blur, invalidates the view's previous-camera correspondence and
late character motion without mutating the host snapshot. A frame latch retains
left-eye cuts if right-side compare assignment restores the original packet.
Resize clears the cache. Legacy DOF uses actual core/output pipeline readiness,
not requested settings still displaying a sharp fallback. Pipeline promotion
therefore cuts history too. Native history consumption is still open.

The new `ray-dof-area-gather.js` factory reuses the disc source via audited,
fail-closed generation seams; original disc bytes remain unchanged. Instead of
integer-radius admission/count steps it integrates the circular aperture over
each receiver pixel square. The primitive splits the first-quadrant integral
into a rectangle and circle segment; signed inclusion/exclusion yields the cell
area. Fully covered/interior and subpixel-center cases avoid unnecessary inverse
trigonometry. Each source retains its own radius and exact textureLoad color.

QA route `?layeredDof=area`; query1 stays binned, disc stays lattice-disc, no-query
selection unchanged. Native exports `dof_area_gather.wgsl` from the SAME factory
and validates with Naga; native runtime dispatch is not thereby implemented.

## Concrete Discontinuity And Repair

Adjacent stored binary16 radii2.828125/2.830078125 differ by0.001953125 full
pixels. The old lattice crosses squared-radius1->2: admitted locations5->9,
and normalized impulse L1 jumps0.8888889. This is a real aperture/focus-change
artifact despite exact total energy and a good static disc.

Actual isolated GPU tests reproduce that old failure and reduce the area
candidate's L1 to0.00048852, below the unchanged.01 gate. All near/far/3selector
cases pass; masses remain within the existing5% tolerance. Receipts and full raw
frames: `docs/evidence/dof-disc-continuity-20261107/` and
`docs/evidence/dof-area-continuity-20261107/`. This tests radius continuity, NOT
general moving subpixel geometry or temporal reprojection.

## Other Executed Gates

Exact area source SHA
`559e3a902a37760f6ce44e7ae1d1eec1d2b7be1f653340989ebc221a95075b8f`.
All GPU jobs serialized with owned6GiB/120s/4GiB-free/256MiB artifact guards,
terminated exit0, no device/validation errors.

- `dof-area-impulse-20261107`: existing21case/126frame energy, centroid and
  mixed-radius-width gates unchanged/PASS; new12case filled-aperture gate PASS.
  Normalized shape L1 ~.00930 atR8 and.00120 atR24; zero dark-core pixels.
- `dof-area-image-20261107`: complete standalone chain, fractional source alpha
  and faint coverage pass. Controlled images are not ordinary game captures.
- `dof-area-owner-20261107`: real owner matches independent chain bytes,
  isolates odd63/65px eyes, and retires Off/disposed resources to zero.
- `dof-area-full-cost-20261107`: complete correction->owner->resolved-optics
  controlled960x544 workload, six normal/repeat readbacks and10frames per selector
  with2warmups discarded. Median/p95 both2.29376ms in this coarsely quantized run.
  Area gather preparation32.83ms, not a portable cold-cache compile guarantee.
  This costs more than the prior disc1.704ms; it is a quality repair, not a speedup.

CPU tests evaluate the actual generated quarter-circle primitive, partition
unity, symmetry and fail-closed source generation. Receipt tests recompute GPU
energy, shape, continuity and timestamps from retained bytes. No new ordinary
GPU scene/FPS acceptance is implied. Final build198.9s/app.95ddef8f3f.js and
offline Cargo/Naga passed. Focused DOF107pass; RHI233pass/4skip. Full Node cohort
exit0, with subsequently added GPU-receipt tests passing independently. Analytic
formula evaluation still has WGSL float/transcendental error, not a universal
exact-arithmetic or physical-visibility proof.

## Known Remaining Defects

- Prefilter merges differently sized sources within one2x2 cell and keeps the
  maximum CoC. Source coherence starts AFTER this lossy stage. A small source
  can still inherit a neighbor's larger footprint; do not claim whole-chain
  mixed-CoC correctness from isolated gather tests.
- Moving blurred character halos can fall on receiver pixels marked as static
  history-eligible. The autofocus guard does not solve propagated dynamic halo
  provenance or vacated-halo rejection. A current/previous reactive-mask contract
  is needed; blindly disabling all blurred-pixel history is not full acceptance.
- Clamp-extension edges are not clipped-image energy parity. General subpixel
  motion, varying-depth occlusion and hidden backgrounds remain open.
- Three legacy selectors still run ONE deterministic candidate operator; there
  is no distinct Noise method. Ordinary UI/method policy, moving-game images,
  frame budget, mobile, native runtime and asymmetric XR remain open.

No default/public activation: keep the original full project goal intact.
