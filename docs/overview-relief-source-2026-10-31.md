# Overview Relief Source Capability

## Status And Scope
Positive numeric/production-compile gate, TOOLS ONLY. No active renderer/native
installation, source-capability publication owner, default change or deployment.
Full original goal and Earth performance remain open. This is compiler-visible
partial evaluation of an immutable packet schema, not header memoization,
runtime loop bounds, geometry removal or the rejected local-DDA BVH replacement.

Do NOT enable from `sceneMode`, altitude, initial overview readiness or skipped
explicit terrain. Orbit camera streaming may upgrade to fine/point data. A v1
shader rejecting v3 data is not an acceptable way to suppress those upgrades.

## Implementation And Invariants
- `tools/candidates/overview-relief-source.mjs` specializes six strictly pinned
  WGSL functions: HeaderOk, SampleHeight, Field, TraceSample, Normal, Distance.
  Valid input is enabled version1, fineOffset[9]=0/cameraPointer[15]=0. Source
  closure reselection removes now-unreachable fine/camera/point helpers.
- Coarse longitude wrapping/poles, radial large-world arithmetic, cell-scale
  normal stencil, root comparisons/retries/tolerances and the v1 iteration
  budget remain original. No new bindings, field substitution or sphere-only
  approximation. Unrelated shader functions stay unchanged.
- Canonical and published directional-bound TraceSample have independent pins;
  published v3 changes do not change the v1 residual. Do not benchmark the old
  slower Expand variant instead of the published source.
- `tools/candidates/overview-relief-capability.mjs` admits exact owned-array
  schema/extent, rejects fine/point/reserved fields and elevation/pole extrema
  outside the declared envelope. It is NOT an immutable publication owner or
  a Lipschitz/geometry certificate: trusted world-data production still owns
  those properties. The descriptor retains no packet reference; caller must
  own bytes through any future upload transaction.

## Evidence
Ten focused tests PASS.104 actual Naga production-profile modules cover dry/wet,
clear/cloud and directional false/true; three additional Naga query modules
validate original/specialized/height-omission control. Strict source drift,
double application, unchanged unrelated functions and v1 arithmetic are tested.
Reproduce with AIR_WGSL_VALIDATOR and:
`node --test tests/overview-relief-source.test.mjs tests/overview-relief-capability.test.mjs tests/overview-relief-fixture.test.mjs`.

Actual WebGPU uses pinned NOAA ETOPO overview
SHA28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b,
2160x1080,9331264-byte GPU packet.304 controlled radial/grazing/nonunit and
polar/longitude-seam queries:272 hits per arm, zero differences in eight
distance/normal/height/field words per query. Flat-height negative control
changes1696 words. Independent result/readback poison, completion/index/enabled
markers and finite checks pass; errors empty. Inputs are controlled, NOT
captured Orbit rays. Isolated query-module compile times are not production
cost. Reviewer found pole-envelope/input-validation/cleanup-reporting gaps;
corrected, repeated actual numeric run still matches exactly/errors empty.

Production compile fixture independently verifies73 source blobs against clean
c2ce0f55462b4a6660dda8a61719f9bf0b27d022 and rejects extra discovered shader
files. Uses its actual SpecularSolarLighting module and RHI explicit scene,
Specular target and continuation layouts:8 storage buffers/7 storage textures.
No mock geometry, alternate optical-depth math or extra binding in this gate.

| Module | WGSL Bytes | Semantic ms | Pipeline Total ms |
| --- | ---: | ---: | ---: |
| Overview candidate | 68759 | 13.600 | 11197.100 |
| Full reference | 87474 | 20.200 | 96011.000 |

One actual candidate-first/reference sequence on the same GPU, errors empty.
Observed~8.57x lower creation time for THIS stage. Driver cache/order uncontrolled;
NOT a guaranteed cold A/B, whole-scene startup, HDR/image equivalence, GPU frame
speedup, native execution or universal one-second compilation. Production page
keeps an active compilation observable rather than automatically restarting it.
Both completed; diagnostic devices destroyed, no active compiler left.

Exact fixtures, hashes, reports and screenshots live under
`docs/evidence/planet-regression-isolation-2026-10-30/overview-relief-*`.
The existing pinned Earth asset is referenced rather than duplicated in Git.
No ordinary scene was dispatched by the production compile fixture.

## Required Integration
Independent source decomposition identifies the next concrete implementation:
1. Bank identity becomes relief capability x cloud capability; keep separate
   graphs/promises and capture target bank through the existing compiler queue.
2. Specialize staged transport AND plain Trace/Direct/Atmosphere sources before
   closure selection, not only Expand or Solar. Initial `uploadGlobalRelief`
   must enforce the same contract as transactional replacements.
3. Camera residency currently publishes synchronously; add pending preparation
   without treating compilation as failed acquisition. Actor CPU/Jolt migration
   must wait for the same ready packet/pipeline cohort before committing.
4. Pair buffer + every-view bind groups + all demanded pipelines in commit and
   rollback. Existing idle-encoder guard stops mid-eye mutation but does not
   invalidate generated-frame/motion/exposure histories.
5. Advertise prepared publication upstream before `shouldRenderRayFrame`, force
   a real packet, publish before all eyes and invalidate accumulation/motion/
   exposure. Recheck growing Specular/Glossy/Indirect/DOF/cloud/lazy-Glass demand.
6. Cloud switching must never select an older relief bank. Scene cancellation
   invalidates pending generations and drains compiler work before retirement.

Relevant actual locations: `rhi/webgpu-pro-pipelines.js` banks/transportGraph/
compilePass/requiredCloudPasses/stopCompilation; `rhi/webgpu.js` initial upload
and prepareGlobalRelief; `engine/terrain/relief-camera-residency.mjs` publish;
`env/browser/app.js` actor migration and upstream real-frame admission.
Native must share the WGSL/capability contract. These hooks are NOT yet changed.
Next gate is that real ownership integration, not a repeat of this unchanged
numeric/compile pair or a tools-only deployment counted as a user-facing fix.
