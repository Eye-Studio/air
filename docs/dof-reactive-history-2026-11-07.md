# DOF Reactive History Candidate

## Implementation

The browser `?layeredDof=area` candidate now computes current motion metadata
after late geometry, then corrected source radiance, DOF and a local reactive
mask before `outputResolvedReactive`. Default/legacy rendering is unchanged.
`rhi/webgpu.js` owns ordering and per-eye output bind-group lifetime;
`rhi/webgpu-dof-owner.mjs` owns resources, compile admission and fences.

`shaders/webgpu/ray-dof-reactive.js` seeds unsafe provenance from character and
rigid material flags or current projected motion, then separably dilates it.
`engine/render/dof-reactive-plan.mjs` bounds both gather and background mip-fill
support, including recursively overlapping odd mip reductions. Geometry plans
are cached by logical view size; only the 32-byte rectangle packet changes.
Each eye is clamped independently. Invalid metadata rejects history.

Three optional full-view RGBA8 masks cost 12*W*H bytes plus a 32-byte uniform.
RGBA8 storage needs no optional texture tier. Maximum dilation radius is 384;
128-thread tiles use 1024 u32 entries. No reactive resource or pipeline is
created for Off or nonreactive owners. Compilation uses the existing serialized
admission queue and rechecks demand after admission.

The resolved finish changes eligibility only, not RGB. Existing production post
checks both current and previous eligibility, so a vacated unsafe halo cannot
reuse stale radiance. This is image-domain DOF provenance, not a complete
transport-reactivity model for reflections or indirect illumination.

## Reproducible Evidence

`tools/dof-reactive-gpu.mjs` runs the actual area owner, resolved finishes and
production post on Dawn D3D12. Retained artifacts:
`docs/evidence/dof-reactive-20261107/`. The three-frame 512x256 fixture moves a
bright character-tagged source, then removes it. Projected velocity is zero in
this fixture: it isolates material provenance, not motion-only GPU acceptance.

At the vacated probe, unmasked history retains red .21350098 while the reactive
chain matches current .125 exactly. A safe patch still accumulates
.125 -> .15625 -> .1796875. Mask coverage is local (42432/131072 pixels), then
zero after removal. All RGB values agree between final-pass variants; raw HDR
and fractional alpha remain unchanged. Validation/cleanup errors are zero,
Off/disposed retained bytes zero. Binary packets, shader/source pins and PNGs
are retained; `tests/dof-reactive-gpu.test.mjs` verifies hashes and controls.

The initial GPU oracle incorrectly required nearest-even f16 stores at every
blend. Its replacement admits only the adjacent f16 bounds of the exact dyadic
.75/.25 mixture; exact representable mixtures and bypasses remain bit-exact.
No image tolerance was increased. This is not a game performance measurement.

The changed owner's nonreactive default was separately replayed byte-exactly:
`docs/evidence/dof-owner-default-after-reactive-20261107/`, including odd eyes
and zero retained resources after Off/disposal. Historical disc receipts pin
their retained owner rather than relabeling old execution as current.

## Host Checks

117 focused DOF tests pass, including the retained GPU receipt. Full Node run:
4530 pass, 39 skip, one resource-contract failure. That failure exposed the
missing `finishReactive` binding-map export; the map and sampled-texture contract
were corrected, then the affected 14-test contract/RHI cohort passed. The entire
five-minute suite was not repeated after that correction. Native Cargo/Naga
check and pass assembly succeed. The final production web build also passes.
These are not game execution checks.

## Acceptance Limits

Native exports/Naga validation exist; native runtime dispatch is not wired.
The mixed-CoC 2x2 prefilter defect remains. Border/occlusion/subpixel cases,
motion-only and asymmetric-eye GPU fixtures, ordinary moving-game images,
frame-budget/mobile/XR acceptance remain open. The three old method selectors
still share one candidate operator. No production activation or deployment is
authorized by these component results alone.
