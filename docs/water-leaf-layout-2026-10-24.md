# Triangle Leaf Granularity

## Candidate And Invariants

`engine/water/triangle-visibility-contract.mjs` exports the single shared
`WATER_TRIANGLE_CLUSTER_SIZE` (restored default32; candidates16/24 rejected). CPU planning/refit in
`engine/water/triangle-visibility-plan.mjs` and all WGSL topology/refit/query
helpers in `shaders/webgpu/water-triangle-visibility.mjs` consume that value.
No per-host numerical fork or runtime legacy-size shader was introduced.

Node32B, Info16B, generated vertices/indices, interval kernels, full query range,
UNKNOWN/tie behavior, stack32 and query work budgets are unchanged. Existing
held generations must never be interpreted with a different compiled layout.
App reload constructs a new matching producer/consumer cohort. At1M triangles,
leafCapacity remains <=65536 and the DFS stack bound remains within32.

Candidate16 changes the actual289024-triangle mesh21845->87381 nodes and699040->2796192bytes
per node buffer. Two leased slots therefore add4194304bytes combined. Candidate24
retains the original21845nodes/699040bytes because its12043clusters still fit
leafCapacity16384; candidate16 crosses that quadtree allocation boundary. This
memory/refit tradeoff is acceptable only if actual scene results and timing
justify it; geometry decimation or silently raising query budgets is forbidden.

## Verification So Far

- Cursor implemented the three source files in an isolated worktree; coordinator
  reviewed and integrated exact selected changes via patch. Independent Codex
  contract/lifecycle/limits review found no actionable source issue, without
  claiming GPU/performance acceptance.
- 172 selected tests pass, including Naga, CPU topology/refit and RHI lifetime
  tests, interval/nearest/endpoint tests and new manual image fingerprint tests.
  Existing mesh vertex and oriented-face hash checks are unchanged and pass.
- Actual `tests/water-leaf-layout-gpu.html`: all87381 node metadata records and
  524286 bound lanes match CPU refit of actual GPU-produced vertices, maxError0.
  A newer wave generation evolves without changing the still-held older tree;
  errors0. Raw `.air-agents/water-leaf16-layout-gpu-20261024.json`.
  Final QA cleanup wrapper gained explicit retirement reporting after this run;
  final32 and24 runs subsequently report resourcesRetiredtrue.
- Assembly passes. Builds retain the two existing terrain ESM warnings.

## Full Image Oracle

Manual `fingerprintFrameImage` in `rhi/frame-image-readback.mjs` hashes the exact
CPU readback copies of all six complete submitted GBuffer/dry/water textures.
`env/browser/modules.mjs` exposes it to the existing manual whole-frame
comparison in `env/browser/app.js`. Ordinary frames do not hash, read back or
allocate anything new. Typed-view offsets, last-byte mutation and malformed
input have Node regressions. Digests compare exact linear bytes, NOT final
post-optics/display, and are not a complete water-quality certificate.

Control build31954e6cd6/charactera99d5e7aca deliberately compiled the same shared
constant as32 solely for this A/B; source was immediately restored to16 before
the candidate build. Fixed time12.5, camera,844x610, all6 original/projected
textures compare exact, nonfinite0, one-byte negative rejected. Both complete
fingerprint sets are saved in `.air-agents/water-leaf32-fingerprints-20261024.json`.
Control120-frame GPU median56.393728ms/p9560.0506368ms, full51-pass coverage:
`.air-agents/water-leaf32-control-20261024.json`.

## Candidate16: Rejected

Build7c30f9a764/character4f644b3cee, same frozen scene and120serialframes:
GPU51.642368ms/p9554.39488ms vs control56.393728ms/p9560.0506368ms.
Admission30.212096ms, child10.354688ms. Despite lower cost, queue1655 reports
13UNKNOWN instead of6, and657complete materials instead of664. Same work budgets
were retained; the larger/deeper hierarchy did not preserve completion quality.

Full fingerprints: all four GBuffer textures and dryRadiance are BIT-IDENTICAL
to32; waterRadiance differs. Both own original/projected comparisons remain
exact with a rejected one-byte mutant. This is a real cross-build water-image
regression that nine sample pixels need not catch. Candidate16 is not retained.
Artifacts `.air-agents/water-leaf16-{queue,fingerprints,performance}-20261024.json`.

## Candidate24: Rejected, Default32 Restored

Build55bc9fcebc/characterf1f1680912: GPU55.640064ms/p9557.99936ms, admission
31.162368ms/child13.238272ms. This is essentially unchanged from the56.39ms
control, while complete materials decrease664->661 and parentUNKNOWN6->9.
Again all four GBuffer textures and dryRadiance match32 exactly, waterRadiance
differs. It is not an accepted performance/quality improvement.
Artifacts `.air-agents/water-leaf24-{queue,fingerprints,performance}-20261024.json`.
Actual24-layout CPU/GPU node agreement also passed21845nodes/131070lanes,
maxError0/held-generation unchanged/resourcesRetiredtrue; correctness of tree
construction alone was NOT enough to accept the scene.

Final build13cf4287d8 restores32. All six COMPLETE texture fingerprints are
identical to the32control, not only nine sampled pixels. Queue restores1655
requests/6UNKNOWN/664complete materials. No console errors. Artifacts:
`.air-agents/water-leaf32-restored-{fingerprints,queue}-20261024.json`.
Bounded manual unresolved-request diagnostics now expose up to8UNKNOWN records,
ranked by visits, without any normal-frame readback. One existingUNKNOWN reaches
256visits/576triangles; the other five stop earlier. Do not assume all UNKNOWN
are budget exhaustion or blindly raise limits to hide the issue.

The shared cluster constant remains32, replacing scattered literals with one
CPU/GPU contract, not claiming a speedup. Any future layout change must pair a
declared work-budget model with retained known results; no silent budget edits.
Next major cost target is repeated slab interval division/preflight per axis.
Consider a tightly guarded SIMD slab specialization with the full original
fallback, proving exact extrema/validity against the canonical implementation
before runtime promotion. Do not retry closest-hit cutoffs or the point-add
branch already rejected in the preceding route.

Complete lake/native/M4/VR/public delivery and the10ms goal remain OPEN.
No production deployment.

## Retained Checkpoint Scope

Final32 actual producer tree again passes21845nodes/131070boundlanes, maxError0,
two generation leases unchanged/evolving and resourcesRetiredtrue. Final selected
integration suite265PASS/0FAIL/0SKIP, including new injected UNKNOWN ranking
regression (not GPU intersection proof), manual hash tests and real Naga checks.

Tracked raw artifacts are copied verbatim under `docs/water-leaf-evidence/` with
the same basenames used above. `docs/water-leaf-source-closure-2026-10-24.json`
lists the exact60-file module/test dependency closure collected by esbuild
from the actual tree QA, frame-readback, reflection-queue and10test entries. Run
`node tools/test-water-component.mjs` for that exact nonempty component suite.
Naga cases explicitly skip when the local validator executable is absent;
that is not GPU or compilation acceptance. Checkpoint
selection is this explicit closure plus scoped tests/docs/evidence, NOT a bulk
dirty-tree snapshot. It includes prior component implementations unchanged by
this layout experiment so their imports are reproducible, not a claim that all
were newly implemented/re-reviewed today.

The primary's browser menu/QA wiring in app.js/modules.mjs is runtime-tested but
outside this component checkpoint. This is not a complete playable game branch,
native parity or a production deployment. Reproduce the standalone tree page
from the checkpoint; use the primary integration tree for full scene captures.

The selected Git tree was exported to a clean directory with ONLY the77 selected
component/test/doc/evidence paths, no node_modules or primary workspace imports.
`node tools/test-water-component.mjs` found109tests:93PASS/0FAIL/16explicit Naga
skips because that exported directory lacks the local validator executable.
The primary's same component suite had109PASS/0SKIP with Naga available; its
broader integration suite had265PASS/0SKIP. Clean import closure is verified,
not a claim that the clean export executed a GPU or a compiler it does not have.
