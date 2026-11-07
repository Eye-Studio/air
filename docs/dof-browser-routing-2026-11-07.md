# Layered DOF browser routing

Successor: `dof-source-radiance-2026-11-07.md` replaces the water exclusion with
source-space correction and resolved optics. The routing below records the
earlier b73758b68 milestone, not the final current texture chain.

## Implementation

The candidate is now imported by `env/browser/modules.mjs` and owned by
`rhi/webgpu.js`, explicitly selected with `?layeredDof=1`. The default remains
the published route. This is integration, not visual acceptance or deployment.

`dispatchFinalOutput` runs the shared four-stage owner after late character and
rigid surfaces, reading raw HDR/depth and writing a separate scratch texture.
The final optics output reads scratch through a dedicated finish bind group.
The exposure meter still reads original HDR. Old output DOF and Smooth post DOF
are not applied again. Progressive preview stays independent of this route.

Compilation is demand-only, readiness is frame-stable, and effective compare
settings determine per-view demand. Each pending output records eye offset and
optical parameters, rather than using mutable settings from another view.
Actual submission/discard and disposal use the owner lifetime protocol.
Generated frames do not open an empty owner frame and retire real-view targets.

Late raster actors with primary water explicitly fall back to sharp output:
status includes `water-source-radiance-pending`. Their current final optics
applies water attenuation at the receiver. Correct source-space attenuation
must precede blur; moving that correction is still required before admission.

## Shared Native Source

`native/tools/assemble-shaders.mjs` exports the same four factory products as
`dof_prefilter/reduce/gather/composite.wgsl`. `native/build.rs` validates them
with Naga, including compute entry, workgroup, bindings and uniform sizes.
There is no native runtime dispatch or resource owner integration yet.

## Verification And Limits

- `tests/layered-dof-rhi.test.mjs`: ordering, offsets, compare, preview, water gate.
- `tests/glossy-copy-targets.test.mjs`: borrowed targets and output-only override.
- `tests/native-dof-export.test.mjs`: exact shared exports and build contracts.
- RHI cohort: 219 passed, 4 skipped, no failures.
- `npm --ignore-scripts run build`: passed, bundle `app.7a9884d6c6.js`.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native -j 2`:
  passed; standalone shared DOF Naga validation executed, no GPU dispatch.

Prior actual owner GPU evidence remains in `dof-resource-owner-2026-11-07.md`.
It does not validate this ordinary game routing. No live browser image, console,
whole-chain frame-time or native/XR acceptance was available. Phase/bin-edge,
occlusion, hidden background and asymmetric projection remain open. Do not
publish this opt-in milestone as a completed fix for the user's screenshot.
