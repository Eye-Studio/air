# Scene Capability And G-buffer Integration

## Implementation

The selected browser Pro factory accepted worldGeometry but did not forward
surfaceWater to shared staged builders. Added strict boolean surfaceWater and
verifiedWaterLaunch factory options, one shaderParams object for ordinary and
all staged families, and game -> RHI -> factory routing. The game derives water
demand from authored waterBodies, not the camera position. A dry RHI rejects
later water topology BEFORE frame assignment, encoder creation or refit work.
Recreate the renderer for changed topology; do not silently use a dry shader.

Retained primaryTransmission demand, stopCompilation/AbortSignal checks,
failed-promise cleanup, color-copy ownership and GPU character refit. No
wholesale import of primary's older lifecycle or experimental water queries.

The candidate also exposed a real pipeline ABI mismatch: shared auxiliary
G-buffer WGSL uses rgba32float for exact surface-ID limbs, while selected WebGPU
layouts/textures still used rgba16float. The shared G-buffer module now exports
proGBufferAuxFormat. All nine Pro layouts and frame-target allocation consume
that same value. The clean older shader exports rgba16float and retains its
existing format; the integrated shader exports rgba32float. Missing metadata's
legacy fallback is rgba16float, not a precision upgrade claim. Native already
uses its matching generated format; no new native binding or GPU allocation.

Primary shared header now rejects scalar/array/null options rather than
silently interpreting legacy false as worldGeometry:true. Tests use the current
options object and retain exact enabled/disabled shader-body comparisons.
Restored main's strict uint32 sceneSeed/per-call LCG and Lake forwarding into
newer primary scene sources, preserving wetness identities/geography and
ordinary nine Math.random draws per sphere. Clean main already had these seeds.

## Evidence

- Clean source checkpoint: full1093PASS/1skip,0fail; web buildPASS4.1s.
  Logs .air-agents/scene-water-clean-tests-20261017-v3.log and
  scene-water-clean-build-20261017-v2.log.
- New tests: scene-water-capability-routing3PASS, including all builder calls,
  invalid flags before allocation, later topology guard and disposal behavior.
  Gbuffer-aux-format-contract1PASS compares actual generated shader declarations,
  nine captured layouts and allocated target descriptors. These are CPU/mocks,
  NOT successful GPU pipeline creation.
- Selected candidate seed tests3PASS and modern header tests4PASS. Additional
  capability tests retain an OPEN local-glass-bypass expectation; not deleted.
- Exact mixed v13 tree7a521fee7c6e4771f4f09fea17e7b5b0aaa51439 on main25ab,
  full1098tests/1079PASS/19FAIL. Logs in
  .air-agents/native-git-candidate-20261017-v13/.
- Captured actual selected Pro factory in wet/dry configurations:21modules
  each,42modules NagaPASS. Dry DirectPrepare113771->52685 characters; no change
  to descriptors except the separately corrected auxiliary format, no missing
  pipeline-layout binding3 format. captured-naga.log. Naga is NOT GPU driver
  compilation, cold-start duration, image agreement or performance evidence.
- Primary HEAD/index are preserved; no website deployment acceptance.

## Limits And Next Work

The clean checkpoint routes options but its older shared builders do not yet
specialize surfaceWater, so do NOT claim the candidate's source-size reduction
for that clean checkpoint or measured FPS anywhere. Common compiler integration
still has19 failures: indexed/sparse helper tests, local glass bypass, native
medium bindings, water diagnostics/status/launch APIs and upscale. Reconcile
real contracts and preserve existing optimized source, not delete failures.

The G-buffer descriptor correction still needs full browser GPU/image/console
acceptance. Metadata/bit-exact uploader tests alone never proved a working whole
browser pipeline. Secondary optical footprints, M4/VR and native/browser whole
parity remain open. No finished-goal or deployed-feature claim.

Codex Linnaeus restored the disjoint scene seed slice and passed3seed/26related
checks, then closed. No Cursor retry after prior empty timeout; no review
acceptance invented. Coordinator owns source integration and runtime gates.
