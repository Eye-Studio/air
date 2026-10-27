# Shared WGSL Selection

## Ownership And Host Wiring

Generic WGSL source processing lives in
`shaders/webgpu/wgsl-module-selector.js`, not the glass feature. Its frozen
`window.EngineWgslModuleSelector` owns functionRange, maskStageComments,
stageHelperRanges, removeStageWrappers, selectStageHelperSource and
selectStageModuleSource. Glass keeps identity compatibility aliases; ABI/layout
and glass continuation generation stay in its existing owner. There are no
fallback copies. All six extracted function texts independently matched
baselinec29ed279 after CRLF normalization; parser semantics were not redesigned.

Browser index, native assembly/validation and standalone source-test/fixture
loaders explicitly load the shared owner first. The any-hit isolated archive
also includes it. `ray-pass-manifest.js` consumes the generic owner directly,
including the existing final transport-stage selection; it no longer requires
the glass owner for generic closure operations. This resolves the ownership debt
recorded in docs/relief-query-profile-2026-10-27.md, not every architecture gate.

## Pass Policy

Final single-entry compute passes trace/resolve/output/outputDof/indirect/
atmosphere now submit their reachable function closure. Resource declarations,
retained function text, order and entry attributes remain unchanged. No new
pass, binding, approximation or disabled effect. The selector validates unused
functions too, so pruning cannot hide unresolved/malformed code.

Monolithic has multiple entries and remains complete. Direct/glass/specular/
glossy inputs remain complete because continuation builders consume uncalled
wrapper functions; their final generated stages already select their closure.
`pruneStageFunctions=false` is the diagnostic unselected source, not a new UI
setting. Do not apply source trimming before these generators run.

| Pass | Global Field Off: UTF-8 Before/After | Global Field On: UTF-8 Before/After |
| --- | --- | --- |
| trace | 100283 / 65428 | 113919 / 77643 |
| resolve | 56582 / 8051 | 70218 / 8438 |
| output | 85205 / 31533 | 98841 / 31920 |
| outputDof | 88635 / 35491 | 102271 / 35878 |
| indirect | 182967 / 81572 | 196603 / 95208 |
| atmosphere | 85920 / 42688 | 99556 / 53535 |

These are source sizes at maxSpheres32, not executed instructions, compile
durations or measured FPS. Resource/global declarations are intentionally kept.

## Verification

Codex specialist Harvey (01a17b74-1287-7943-bb8d-099b68eb4173) extracted only
the shared owner/glass aliases/new focused test, returned8PASS and was closed.
Coordinator independently checked exact extraction text, updated host loaders,
enabled simple-pass selection and added an independent host test.

- `tests/wgsl-module-selector.test.mjs`:8cases covering standalone ownership,
  exact offsets, comments, transitive/global roots, nested templates/attributes,
  malformed/unresolved omitted code and compatibility identity.
- `tests/primary-pass-closure.test.mjs`: six real compute passes across absent
  world/sphere/global relief, built WITHOUT any glass/continuation builder;
  exact retained bodies/globals and idempotence, plus untouched multi-entry and
  continuation inputs. Atmosphere-specific existing tests remain.
- Full Node1713PASS/15skip/1728total35.30s. The initial two capability tests
  assumed unused helpers would stay present; they now test flag forwarding in
  unselected assembly AND default/disabled behavior after selection. Historical
  body/emitter hashes were not repinned.
- Default pass assembly and offline native Cargo/Naga PASS9.80s.
- Actual RTX3060Ti Vulkan WorldDry core warmup/capture runs pass for actorless
  and astronaut requests:4.596s/5.829s total readiness, including3.66s/5.24s
  texture work. Per-stage observed times retained in the evidence excerpt.
- Same DX12 test passes:15.527s/12.270s readiness, including textures; pipeline
  policy reports configured DXC/legacy=false. This is not a new HAL/DLL-load
  audit. Both tests execute the actual core graph and finite image checks;
  optional Indirect/DOF/full-scene performance are not thereby accepted.
  They draw the SAME empty-actor frame for both resource-demand requests, not
  a visible astronaut. Excerpts: docs/evidence/shared-wgsl-selection-2026-10-27/warmup.txt.

Correct test target is
`gfx::ray_init::gpu_tests::actorless_native_warmup_gpu` with `--ignored --exact`.
The first mistaken module filter matched0tests and is NOT counted as a GPU pass.
Final targets executed1test each. Cache state, clocks and other native GPU
contexts remain uncontrolled: do not claim cold-start improvement or100FPS.
The existing native window/server were not restarted or duplicated.

Build, fresh ordinary browser image and production promotion are separate gates.
All original planet/native/performance/source-detail/water/rocket/XR requirements
remain open; this checkpoint is common-source architecture, not full completion.
