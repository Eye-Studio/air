# Detailed Relief Source Cohort Integration

Successor to `single-point-relief-source-2026-10-31.md`. The earlier actual GPU
geometry/compile receipts are unchanged and were NOT rerun as new evidence.
Previous continuation was PROGRESS: actual detailed-source geometry/compile
gates completed and private checkpoint b8043029 pushed.

## Implementation

Research: `.air-agents/release-validation/menu-route-96812632`.
Clean candidate: `.air-agents/release-validation/single-point-cohorts-main`,
base03116ae1, staging e24d6db8 plus browser registration19cefe22. Only18 named
implementation/test files were overlaid; browser initial selection/registration
were patched separately to exclude camera probes and other research hooks.
Default full selection remains unchanged. Candidate remains loopback opt-in
`framePerf=1&reliefSourceCohorts=1`, not production enablement.

- `shaders/webgpu/single-point-relief-source.mjs` is the canonical pure pinned
  transform. Tools re-export it. Registration is shared by browser modules,
  native shader assembly, assembly validator and test loader.
- `shaders/webgpu/ray-pass-manifest.js` selects the new `single-point-v3`
  capability for simple passes and all four transport families, then reselects
  reachable closure. Full/default source and shader ABI remain unchanged.
- `engine/terrain/relief-source-capability.mjs` owns both CPU schema admissions
  and `selectReliefSourceCapability`. Tools re-export the single-point admission.
  Valid v3/parent1/fine602/point data select the specialized source; v4, parent2,
  summaries, incompatible and invalid shapes select full. This selection is NOT
  replacement validation for the actual generic GPU packet producer/uploader.
- `rhi/webgpu-pro-pipelines.js` banks by relief capability and cloud capability.
  Preparation jobs/failures are capability-local, so a failed specialization
  cannot poison full fallback. Explicit commit re-resolves the target and checks
  current reflection/DOF/cloud demand. Full is absorbing: stale preparation
  cannot downgrade a full publication. Single-point receiving overview data
  selects full rather than using incompatible specialized code.
- New-bank compilation is background relative to complete active-image families.
  First-transmission observation still fences speculative work outside the
  compiler slot. Stop drains every pending capability job and all started leaves.
- `rhi/webgpu.js` copies specialized packet bytes before asynchronous compilation.
  Shader bank, relief storage and all eye bindings commit together with rollback.
  Even same-capability deferred packets recheck active source before allocation;
  a stale overview packet cannot publish under a newly active point shader.
- Browser initial admission uses actual loaded packet schema, not scene names or
  altitude. Existing real-frame/history reset and world/Jolt publication owners
  are reused, not bypassed by compiler callbacks.

## Evidence And Remaining Gates

Research full suite with actual Naga:3027PASS/1skip/0fail,90.101s, concurrency4.
Initial unbounded full run3022PASS/5fail/1skip: four legacy RHI fakes lacked the
real full-capability field, now corrected; one actual physics data wait expired
under concurrent load. Unchanged physics+affected RHI tests then26PASS/0skip
in38.991s, followed by the full successful bounded-concurrency run. No production
physics timeout or geometry assertion was weakened to make it pass.

Focused coordinator transition/publication suite35PASS, including real Jolt
translated-boundary publication. New bank tests exercise overview->single,
single/cloud demand, incompatible overview->full, isolated falsey failure,
stale full precedence, growing reflections/DOF and cloud catch-up. RHI tests
exercise owned bytes, two-eye bindings, v4/parent2 fallback and stale source guard.
Worker shared-source suite13PASS/0skip with192 Naga validations; assembly check
passed. Independent reused Codex worker reviewed coordinator integration read-only
and found no concrete concurrency/demand defect; no additional runtime test.

Initial clean suite ran before environment staging:2650PASS/2fail/26skip.
The two failures were missing local node_modules/Jolt and BMNG manifest. Existing
node_modules junction and warm inputs were then staged:79056 immutable binary
hardlinks/1033 independent metadata/pkg copies,30 existing files verified exact.
No downloads, data recooking, source input mutation or new server/native window.
Final clean suite2672PASS/0fail/6skip in68.773s with actual Naga, concurrency4.
Five skips were absent permanent point-window/region fixtures; these were then
staged separately (8immutable binary links/8independent JSON copies). The sixth
is the existing opt-in standalone GPU marker harness. Run the five fixture-based
tests separately after staging instead of recounting the whole suite as new.
Assembly validator PASS. Initial web build PASS119.3s/app.964b2c848a.js/
character.4cd84a7506.js. Build-info reports local changes because generated logs
were untracked in the source worktree; it is NOT a clean-artifact provenance gate.
Native and remaining fixture checks must be recorded after their actual handles
finish; none of these checks establishes runtime acceptance.

Native offline check gl-native PASS21.00s/52warnings, root shared target directory,
session7771 terminal exit0; no executable window/GPU pipeline dispatch. The five
previously skipped fixture cases now exercised in a nine-test affected suite:
9PASS/0skip/0fail39.981s (session27212 terminal exit0), including real Jolt point
window swaps and service-restoration publication. Only the pre-existing opt-in
standalone GPU marker test remains unexecuted in the clean full run.
Generated logs were moved outside the source worktree; git status became empty.
Clean-provenance rebuild session69874 TERMINAL exit0/PASS122.1s, dirty:false,
revision19cefe229f73a73d5b4729fad4097616ec5caff6, app.d762a1f451.js,
character.4cd84a7506.js, styles.be87a848e6.css. Source git status empty and remote
codex/single-point-cohorts-candidate-20261031 resolves to the same revision.
This rebuild corrects build-info identity; NOT another shader-compile benchmark.
Generated evidence prefix `single-point-cohort-` in
docs/evidence/planet-regression-isolation-2026-10-30 preserves logs/build-info.
All compiler/test/build handles mentioned here are terminal; no new server or
native window remains. Existing root HTTPS4173/dist was NOT replaced by candidate.

Still OPEN: actual current-cohort browser pipeline compilation, complete Solar
dispatch/HDR equality, ordinary moving/stereo startup and full-frame FPS, native
runtime selection/data publication, and public delivery. Native shares the source
generator but still selects full at runtime. Existing browser control/retirement
is unverified; no URL-policy workaround or unrelated Chrome termination used.
Full platform-parity goal remains active. This milestone is source integration,
not a declaration that public Earth performance is fixed.
