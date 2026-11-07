# Frame-Local Aperture Integration Ownership

## Scope

The reported scene image contains displaced copies of spheres and shadows,
not accepted continuous defocus. The ordinary renderer still uses the legacy
sparse optical path. This candidate is not enabled in ordinary gameplay and
is not a visual repair, complete optical frame, native owner, or FPS result.

## Implementation

- `rhi/webgpu-aperture-integration-owner.mjs` owns two shared integration
  pipelines, bounded F32 ping-pong means, cropped demand and uniform arenas.
- `engine/render/aperture-samples.mjs` supplies deterministic equal-weight
  disc quadrature, 4..4096 samples in exact F32 quarter-turn groups. Hashed
  seeds rotate the sequence; equal radial-area strata preserve the second
  moment. Finite quadrature is not proof of a filled bokeh image.
- `env/browser/modules.mjs` exposes factories only. Importing does not request
  pipelines, allocate textures, or activate the optical path.
- The shared integration kernels and packet remain those documented in
  `dof-aperture-integration-2026-11-07.md`.

## Invariants

Each frame uses immutable dynamic uniform slots and one contiguous upload at
seal. Tile samples are strictly ordered; index zero resets means. Resolve
requires all samples. Tiles sharing a target cannot overlap. Demand is copied
from the full-view R32Uint COPY_SRC texture with eight-pixel-aligned tile
origins. Generation and opaque token checks reject stale host sequences.

The caller must actually submit before `afterSubmit`, permanently abandon
discarded encoders, and supply fresh immutable scene/radiance publications.
Host sequence checks cannot prove radiance provenance. In-flight arenas are
reused only after successful fences. Failed fences quarantine resources until
confirmed device loss. Teardown does not await an unused compiler; late
success or rejection cannot publish readiness or start the next stage.

Budgets cover descriptor bytes, not driver/pipeline overhead or external
textures. CPU staging is reported separately. Default Off is allocation and
compile free. No temporal radiance history is introduced.

## Reproducible Checks

`node --test tests/webgpu-aperture-integration-owner.test.mjs tests/aperture-samples.test.mjs`

Seventeen tests pass: sequence/budget/alias/crop/fence/discard controls,
late compiler success and rejection, disc moments and analytic half-plane CDF.

`tools/aperture-integration-owner-gpu.mjs` takes absolute Dawn module and NEW
output-directory paths. Run through the existing bounded GPU job policy.
Local run `.air-agents/aperture-integration-owner-reviewed-20261107/gpu/`
passed six D3D12 controls: full/partial demand, four-tile full/partial demand,
new-frame reset and discard retry. Outputs match retained integration kernel
controls byte-for-byte; sources remain unchanged and disposal reports zero
retained bytes. The raw report is local evidence, not a tracked release receipt.
This fixture integrates retained HDR inputs; it does not render a fresh full
aperture image or measure game performance.

Full Node suite: 4639 passed, 38 skipped, zero failures. Offline native
`cargo check --manifest-path native/Cargo.toml --bin gl-native` passed with
existing warnings. Assembly validation passed; it is not GPU compilation.
Web build passed in 220.9 seconds. This is packaging time, not shader compile
time or game startup latency.

## Open Gates

Conservative automatic demand, remaining sampled transport and late raster,
complete scene image against an independent optical reference, frame budget,
ordinary browser acceptance and native/mobile/XR resource ownership remain
open. Do not deploy this candidate as the screenshot fix.
