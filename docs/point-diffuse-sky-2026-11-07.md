# Point-Origin Diffuse Sky

Follow-up numeric GPU acceptance: `tools/point-atmosphere-gpu.mjs` executes the
exact canonical atmosphere density, optical depth, camera and point integrators
over controlled spherical geometry (NOT production relief/height ABI). Hidden
owned D3D12 child18436 exited0 in0.753s under6GiB/120s/4GiB-free/256MiB caps.
Eight cases/128floats: point/reference and shifted-camera point outputs match
bitwise in this fixture; four daytime RGB camera-bug witnesses exceed1e-4.
Maximum old-camera RGB shift0.6589843. Deliberately restoring camera origin
fails the comparison; omitted dispatch retains poison. Validation errors empty.
Receipt/source/binaries: `docs/evidence/point-atmosphere-gpu-20261107/`.
`tests/point-atmosphere-gpu.test.mjs`:3PASS including stale/nonfinite/zero-only
and alpha-only rejection. Production stabilized altitude still uses the camera
as a precision reference: this fixed-model result is NOT portable bitwise
camera-invariance evidence for the real large-world solver or a doorway image.

## Implementation

The ordinary shared `indirect` pass now evaluates directional atmospheric
radiance at the secondary ray origin on misses, and at the secondary surface
position for the existing approximate hit-sky term. Previously both evaluations
used the camera position. Coordinates remain in the existing render-relative
frame, with the same `uBodyCenter()` and metric distances.

- `shaders/webgpu/ray-atmosphere.js`: optional source generation derives
  `integrateAtmosphereSegmentAt(origin, rd, maxDist, traceBody)` from the one
  canonical integrator, changing only its signature and four camera-origin
  expressions. Density, phase, solar occlusion, quadrature and extinction math
  are not copied by hand or retuned.
- `shaders/webgpu/ray-sky.js`: `getDiffuseSkyColorAt` retains atmosphere enable
  and gravity-body clipping policy. Stars and the solar disk are not added as
  diffuse sky light.
- `shaders/webgpu/ray-shading.js`: the two secondary sky call sites use `ro`
  and `pos`, respectively. Visibility, sample count and all energy factors are
  otherwise unchanged.
- `shaders/webgpu/ray-pass-manifest.js`: selects the point-origin variant only
  for `indirect`, shared by browser/native. The normal dependency selector
  removes the unused camera-origin integrator before driver compilation.
  Internal `pointDiffuseSky:false` is an exact diagnostic control; malformed
  nonboolean options fail closed. No new resources, bindings or settings UI.

Source factories default to their prior output so other consumer roles do not
receive new shader code/cache keys. Independent `git show HEAD:<source>` vs
working factory evaluation confirmed exact default output for atmosphere, sky
and shading at predecessor `42fa414ae`. Tests pin atmosphere/sky hashes and
compare every non-indirect pass byte-for-byte between the two policies across
Lab, dry world and wet relief profiles.

## Verification

- `node --test tests/point-diffuse-sky.test.mjs`: six PASS, contributed by the
  existing Codex specialist and reviewed by coordinator. Covers exact origin
  substitution, wrappers, enable/body policy, isolated routing, DCE and rejection.
- Combined point/segment/secondary/solar tests: 19 PASS.
- Six existing sky/cooperative/reflection regression files: 43 PASS, two
  optional standalone Naga tests skipped; frozen projection hashes unchanged.
- `node native/tools/validate-pro-passes.mjs`: eleven pass assemblies PASS.
  Selected indirect source is 82,037 characters versus 82,129 before this step;
  source size is NOT performance or compilation-time evidence.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native -j 2`:
  PASS, including build-script Naga checks. No GPU execution.
- Full `node --test --test-concurrency=2 --test-reporter=dot tests/*.test.mjs`:
  exit 0. Expanded non-indirect profile checks were run separately afterward;
  all six focused tests pass.
- `npm --ignore-scripts run build`: PASS in 186.3 seconds, reusing SHA-verified
  BMNG assets. No new geographic data cook or public release; local-change
  bundle `app.9f0717fcf9.js` retains the predecessor revision marker.

## Open Limits

This is a directional-radiance origin correction, not the final analytic
visible-sky irradiance solution. Existing one-bounce sampling, four rays,
fixed-direction secondary hit approximation, 80m gate and indirect energy
normalization remain. No aperture/environment importance sampling or sky LUT
was added. No ordinary-browser image, GPU timing, full FPS or deployment
acceptance follows. Legacy monolithic path sky calls retain their old policy;
do not claim every compatibility path has the new origin behavior.

The Earth house currently has a 2x2.05m front door and two 1x0.8m rear windows,
defined in the tangent-frame producer `engine/scene.js`. A future aperture
integration must export actual frames from that producer, not infer world-axis
rectangles from OBB names or place fake lamps in the openings.
