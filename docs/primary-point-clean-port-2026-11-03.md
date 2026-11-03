# Primary Point Accelerator: Clean Main Port

## Scope

Branch: codex/primary-point-clean-port-20261103, based on main 34534c7d2.
This is a selective host integration of the reviewed eleven pure modules from
79ac572ff, not a merge of the older research branch. It is primary ray-query
acceleration, NOT geometry LOD, frame generation or a new terrain representation.
The full platform/game/performance goal remains open.

## Implementation

- CPU source and qualification: engine/terrain/point-source-bounds.mjs,
  point-frame-segment.mjs, primary-ray-envelope.mjs,
  point-view-qualification.mjs and point-view-plan-packet.mjs.
- Shared shader generators: shaders/webgpu/point-view-root.mjs,
  bracketed-relief-refinement.mjs, point-seed-writer.mjs and
  primary-planet-seed.mjs. Browser and native assembler register the same factory.
- GPU owners: rhi/point-seed-writer.mjs and primary-point-seed-resource.mjs.
  Scene buffers own CPU sources. Resource borrows them and owns writer/texture.
- rhi/webgpu-scene-buffers.js publishes buffer/frame/source atomically with
  rollback, failure cleanup and retirement. Rebase changes the copied frame.
- rhi/webgpu-pro-pipelines.js and webgpu-frame-targets.js add sampled group 2
  only to opted-in Trace. Existing transport layouts remain unchanged.
- rhi/webgpu.js owns seed frame begin/finish on submission, failure, refit retry
  and disposal. Constructor retains a newly created resource BEFORE late stage
  cancellation is checked, so cleanup cannot lose its ownership.
- env/browser/primary-point-seed-policy.mjs permits only loopback Earth with
  global relief, no rocket, and exactly one each of planetPrimary=1,
  planetPointSeed=1, framePerf=1. Public/default operation stays disabled.

UNKNOWN always uses canonical Trace; unsupported stereo/blended sources do not
gain seed authority. CPU preparation failure clears stale plans and caches the
failed source/view snapshot rather than retrying each frame. GPU errors remain
errors. Full canonical normal/material/local-object competition is retained.
The 16-leaf bounded planner and all five legal coverage phases are unchanged.
No mesh scheduler, raster seed, diagnostic uniform or native CPU preparation
was imported.

## Evidence

- tests/point-seed-clean-core.test.mjs: all eleven donor SHA identities/import
  closure, real writer/owner preparation-failure recovery and writer Naga.
- tests/point-seed-clean-integration.test.mjs: loopback/unique-parameter policy,
  default opt-out, Trace-only contract, late-cancellation ownership and explicit
  Naga checks for full, single-point fused, and point-pair Trace.
- tests/point-seed-scene-buffer-lifecycle.test.mjs: 15 executed cases including
  commit/rollback, rebase, source retirement, failed allocation/write/factory,
  null default factory and the actual live CPU source.
- Independent Halley read-only host lifecycle review found no actionable
  defects; coordinator subsequently found and fixed late-stage cancellation.
  Existing extracted-function tests were updated with disabled seed fixtures.
- 40 default shader outputs byte-match the HEAD manifest across ten passes and
  four profiles; explicit false also equals omitted.
- node native/tools/validate-pro-passes.mjs: PASS (assembly only).
- cargo check --offline --manifest-path native/Cargo.toml --bin gl-native:
  PASS, 52 warnings; this does not establish runtime parity.
- Final full tests:2941 total,2933PASS,8skip,0fail in52.355s with explicit Naga.
  Earlier complete npm build passed in150.7s and reused SHA-verified
  ETOPO/BMNG/pyramid assets. Final build after the late-cancellation fix PASS
  in130.6s: app.db983afddb.js, character.0390a25296.js,
  styles.be87a848e6.css. Build revision is34534c7d2 with local changes, not a
  public delivery revision.

## Open Acceptance

No new browser GPU execution, screenshot, moving-view quality, final HDR image,
foreground FPS, native gameplay or public delivery is claimed for this port.
Prior fixed-pose research timing is closed and is NOT a current-main speedup.
Next: ordinary opt-in image and error checks, source/view/rebase/five-phase/
grazing/blend coverage, then useful whole-frame ON/OFF/ON cost. Keep default off
until these gates pass. Do not retime the unchanged old fixed pose.
