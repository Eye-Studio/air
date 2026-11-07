# Per-Pixel Optical Estimator

## Decision

The fresh sixteen-point frame from `dof-fresh-frame-2026-11-07.md` visibly
duplicates objects because its lens locations are coherent across the image.
This optional successor assigns radial strata and rotated quartets separately
to each pixel. Inspected controlled images replace coherent copies with
sampling noise. They are still too noisy for visual acceptance; this is an
estimator building block, NOT the repaired game effect or a release.

No ordinary/native runtime activation, denoising, temporal policy, game FPS or
deployment is included. Four-sample and sixteen-sample errors to the finite
reference remain large. Do not promote this by claiming that noise alone is
physically correct finished bokeh.

## Shared Source And Ownership

- `engine/render/aperture-pixel-samples.mjs`: strict 16B uint packet snapshot
  `[sampleIndex,count,seed,enabled]`, count4..4096 in multiples of four; CPU
  sampler used by the independent camera reference. Hosts must keep uploaded
  packet storage immutable until its submission is consumed.
- `shaders/webgpu/ray-aperture-pixel-sampling.js`: matching integer hashes,
  jittered radial-area strata and exact quarter turns. Guarded F32 rounding
  keeps lens coordinates within the disc. Finite hashes are not a continuum
  unbiasedness proof. Caller coordinates are view-local, not atlas offsets.
- `shaders/webgpu/aperture-pixel-transport.mjs`: specializes the audited optical
  visibility and five-stage Direct. Each invocation initializes a private lens
  before camera helpers run; the same seed/index/count/pixel determines the
  ray in visibility and every lighting stage. Nominal precision anchors are
  not globally replaced. Old canonical/default builders remain unchanged.
- `tools/helpers/aperture-pixel-fixture.mjs`: explicit Lab-only GPU fixture.
  Its independent reference reads CPU per-pixel origin/direction records and
  uses unadapted canonical transport. Reference-only camera override is not
  valid for planetary precision anchors. Bounds checks precede storage reads.
- `tools/aperture-pixel-frame-gpu.mjs`: fresh per-pixel scene integration,
  independent F64 averaging, fixed display transform, explicit error scopes,
  bounded cleanup and device-loss deadline. No history or implicit extra
  blur is used to conceal grain.

The fixture retains immutable per-dispatch packets, consumes reused primary
buffers/scratch/HDR in visibility -> Direct -> accumulate order, submits
before acknowledging integration ownership, and checks zero retained bytes
on teardown. It does not establish an ordinary full-frame resource owner.

## Evidence

`docs/evidence/aperture-pixel-20261107/index.json` pins 41 actual D3D12 artifacts
and eleven source snapshots. Large buffers are losslessly compressed; raw and
stored hashes are independently checked. Numeric bytes are strict. Current
source comparison tolerates checkout CRLF/LF conversion only.

The previous finite256 reference is reused only after checking exact scene
inputs and canonical five-stage shading source, with reference entry rewrites
removed. It is not relabeled a new converged continuum reference. Per-pixel
CPU reference radiance itself is freshly rendered and retained for every ray.

| Samples | GPU vs CPU-ray/F64 mean | Maximum parity error | Mean error to finite256 |
| --- | ---: | ---: | ---: |
| 4 | 0.00011879 | 0.00170898 | 0.14857539 |
| 16 | 0.00013773 | 0.00097275 | 0.05364669 |

The actual harness rejects parity above .004. Neither row passes visual
quality. PNGs are checked against the same captured linear HDR, not separately
authored or generated pictures. No controlled GPU timestamp/performance gate
was run. Compilation measurements are only for these small Lab modules on
this one D3D12 driver, not every profile/platform.

Focused verification:

`node --test tests/aperture-pixel-samples.test.mjs tests/aperture-pixel-transport.test.mjs tests/aperture-pixel-evidence.test.mjs`

Twelve tests cover packet validation, F32 disc/quartet/moment properties,
canonical builder nonmutation, private-state initialization, rejected wet/
deferred contracts, retained input/output/source pins, independent reference
averaging, strict radiance parity and preview consistency. The reference
entry guard-order test covers source ordering, not a separate odd-size GPU run.
Full Node suite: 4659 passed, 38 skipped, zero failures (93.89 seconds).
All owned GPU, exporter and Node processes are terminal. No ordinary runtime
entrypoint changed, so this milestone does not claim a new web/native launch.

`native/tools/export-aperture-pixel.mjs` exports visibility plus five Direct
stages for Lab, dry world and dry world with overview relief. Actual local
Naga validation passed all eighteen modules using the existing validator.
Output: `.air-agents/aperture-pixel-native-20261107/manifest.json`. It is local
compiler evidence, not native GPU execution, startup or image acceptance.

## Next Runtime Contract

Do not repeat sample-count trials as a substitute for integration. The next
step is one authoritative optical ray consumed across the entire render graph,
then bounded reconstruction/history with scene, camera and disocclusion
invalidation and a screen-resolution image/cost gate.

The targeted audit found `gbufHit3.xy` stores UV and `.zw` is written zero by
`ray-pro-gbuffer.js`; however it is RGBA16F. If `.zw` stores lens XY, primary
must trace the same quantized coordinates that consumers read. Otherwise use
a separately budgeted F32 ray-state target. Do not store F32 lens points there
and silently reconstruct a different ray from F16 values.

Pinhole entry consumers still include Direct, Indirect, Specular, Glass,
Glossy and atmosphere. Finish/lens/motion also have camera-dependent behavior.
Keep nominal `uCamPos()` for world precision anchors; move physical camera
legs explicitly. Indirect primary surface reconstruction needs the same ray.
Water and cooperative/adaptive atmosphere need their own qualification.

Late character/rigid raster does not update Hit3 and remains pinhole. Clearing
lens metadata cannot repair its sampled visibility. A candidate may keep that
incompatible path out of admission, but the final game fix must include the
astronaut and required effects; excluding them does not satisfy the goal.
