# Source-space water radiance before DOF

Supersedes the wet/late-raster exclusion in `dof-browser-routing-2026-11-07.md`.
The candidate still requires `?layeredDof=1`; default/public output is unchanged.

## Implementation And Invariants

Two shared auxiliary manifest passes are demand-compiled, never core/default:
`outputRadiance` applies the existing `attenuateLateRasterCharacter` policy to
each source pixel using its own metric Hit0.w and late-raster Hit2.b flag.
It preserves source alpha. `outputResolved` retains ordinary optics/history/
focus output but reads corrected radiance without applying water attenuation
again. Existing factory/selected output bytes are pinned unchanged in tests.

The browser final chain in `rhi/webgpu.js` is now:

1. All late character, rigid and plume writes finish in original fxColor.
2. Source correction reads fxColor/Hit0/Hit2 and writes fxScratch.
3. The shared DOF owner reads fxScratch and composites into fxTemp.
4. Resolved optics reads fxTemp and writes ordinary scene/focus targets.

Original fxColor remains untouched for exposure metering. No provenance flags
are cleared. Eye offsets and partial workgroups are bounded independently.
`rhi/webgpu-frame-targets.js` borrows existing textures; no extra full-size HDR
allocation. `createDofOutputBindGroups` binds source and resolved stages lazily.
The correction has only four group1 storage textures after module selection.

Readiness is snapshotted AFTER core/cloud publications. A newly published bank
without these optional pipelines falls back to ordinary sharp output and resets
history, then prepares them on demand. Turning Off during preparation prevents
subsequent stages; already issued driver work cannot be cancelled.

Native assembly exports the same manifest sources to
`dof_source_radiance.wgsl` and `dof_resolved_output.wgsl`. Build-time Naga validates
both entrypoints/workgroups. Native host dispatch remains unimplemented.

## Evidence

`tools/dof-source-radiance-gpu.mjs` executed the exact generated source shader
on Dawn D3D12 under owned 6GiB/120s/4GiB-free/256MiB-output guards. Receipt and
raw packets: `docs/evidence/dof-source-radiance-20261107/`. Source SHA-256:
`c03ae029afeca9095897e084e9afa58f9fbdca89650f49d26b30fbd7531556d1`.
Twelve controls cover underwater/above/disabled water crossed with omitted,
left-only, both-eye and repeat dispatches. Positive/nonpositive depths, ordinary
and character/rigid provenance, fractional alpha and raw-input preservation
pass. Odd 3px eyes in an 8x3 shared target leave inactive pixels poisoned.
Validation/device/cleanup errors: zero. This is NOT a game or FPS benchmark.

`tests/dof-source-radiance.test.mjs` pins the exact receipt/source and legacy
bytes and evaluates generated source-depth behavior. Host tests cover binding
aliasing, late-layer ordering, compare settings, Off interruption and cold-bank
publication fallback. RHI cohort: 222 passed, 4 skipped. Focused DOF cohort:
79 passed. Offline Cargo/Naga passed. Final production build passed in180.5s,
bundle `app.d0e51d6640.js`, including the bank-publication correction. Fresh full
Node source suite (`--test-concurrency=2 --test-reporter=dot`) exited0.
Evidence is marked `-text` in `.gitattributes` to preserve exact receipt bytes.

## Open Acceptance

The underlying existing water extinction policy is unchanged; this does not
add missing underwater scattering/refraction accuracy. Actual full-chain
ordinary images/console/frame time, impulse-through-water images, near/far
occlusion, hidden backgrounds, phase/bin boundaries and asymmetric XR remain
open. The two new passes are not proof that all three bokeh modes look correct
in the game. No production activation follows from this evidence alone.
