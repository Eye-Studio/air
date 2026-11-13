# Camera volume: first full-RHI HDR gate

Predeclared before GPU execution. Previous milestone2abb241a0 contains OFF source,
owner and isolated storage qualification, not scene admission. Original broad
platform/performance goal remains active.

## Execution boundary

Use the existing Rocket twelve-state authored near-ground full-RHI capture:
`AIR_ROCKET_AERIAL_RGB_COMPARE=1` and explicit `AIR_ROCKET_AERIAL_VOLUME=1`.
Keep required near-ground/UI-lighting/camera-residency/view/Sun sweep flags.
Source root is the isolated quarter candidate9516f7a29, retaining its original
scene, packet, global field, camera and canonical atmosphere. The root's new
volume source/layout/owner/QA adapter are explicit additional sources with
captured bytes and SHA256, not falsely part of that older checkout.

Fixed configuration: tilePixels16, depthSegments32, farDistance1000000m,
depthScale1m,64MiB hard resource budget. No post-result depth/spacing tuning.

The headless-only beforeRendererLoad hook replaces the optional field factory
and resource owner. The producer entry alias matches the existing field pipeline
API. Only the two exact field bind-group layouts change to3D; remove the old
producer's unused G-buffer bindings. No ordinary browser/native registration,
default activation, new UI setting, world/asset changes, sky replacement or
scene-quality downgrade. Preserve canonical fallback and all original transport
bodies. The comparison owner captures two outputs from the same inputs/encoder.

## Required evidence

- All12states: view ground/horizon/sky, then Sun10/0/-5 ground/horizon/sky.
- Existing finite raw HDR threshold unchanged:1e-4+.01*max(abs(reference),.01).
  Replay every raw padded buffer independently; missing/nonfinite/truncated
  inputs or mismatch against recorded metrics fail evidence validation.
- Explicit adapter receipt proves source builds, both layout adaptations,
  owner construction and successful encode calls. Real GPU pass records must
  contain the volume producer+resolve in at least12 complete comparison frames.
- Capture source provenance, added source bytes/hashes, settings, packet,
  reflection/core readiness, final diagnostics and process terminal status.
- Failures remain evidence; no unchanged retry, threshold waiver or promotion.

These comparison frames deliberately execute extra work and qualify NO
performance result. Stored HDR is captured before late rigid composition;
passing this gate does not qualify final silhouettes/plume, ordinary browser,
native/Metal, motion, final-image or whole-frame cost. If HDR fails, inspect the
actual failing case before any other implementation. If HDR passes, separately
predeclare the existing paired whole-frame cost and final-display gates.
