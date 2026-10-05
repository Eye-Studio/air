---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

# Air Render Validation

Use for graphics work in Eye-Studio/air. Paths and commands below are relative
to the repository root. This is evidence collection, not permission to change
the user's graphics preferences or replace their scene.
Use `skills/feature-map.md` for evidence routing and `skills/air-physics/SKILL.md`
for real solver execution gates. Record main-tree versus candidate revision.

## Establish A Baseline

Record revision and dirty changes; scene/spawn/camera/time; adapter/backend;
viewport/render scale; monolithic/pro; solver; shadows; DOF; temporal and frame
generation settings. Reuse an already open application tab. If several tabs
exist, identify the intended URL before interacting; do not create duplicates.

Use available approved browser tooling and its documented APIs. If no usable
browser connection exists, say which runtime checks are blocked. Do not turn
source inspection into a claim about the displayed image.

## Validation Levels

1. Run `node native/tools/validate-pro-passes.mjs` for shader assembly and
   unresolved function-name checks. It is regex-based, not a WGSL compiler.
2. Run `npm run build` when JavaScript/assets/build inputs change. A bundle is
   not a validated graphics pipeline.
3. For native/shared shader changes, run
   `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`.
   Its build step validates all active generated WGSL through Naga, including
   pro shaders. This still does not create/execute their GPU pipelines.
4. Compile/create affected pipelines on the actual backend and inspect shader
   diagnostics, validation scopes, uncaptured errors, and device loss. Ensure
   the updated asset revision was loaded.
5. Reproduce the reported visual defect at the original view, then test the
   smallest relevant regression matrix. Compare before/after images or motion
   sequences. A black screen or silent disabled effect is not a fix.
6. Measure with the same settings after warm-up. Separate CPU update/submit,
   actual scene renders, GPU pass times, and presented frames. Report median
   and tail frame times with sample duration, not just the HUD's best FPS.

## Relevant Regression Matrix

Choose cases affected by the patch rather than testing every option blindly:
lab/orbit/Earth; monolithic/pro; free/third-person; still/moving camera;
animated character; one/two lights; near/far glass; resize and scene transition.
For performance comparisons disable frame generation and automatic resolution
changes first, then measure their enabled behavior separately.

Inspect resource allocations and uploads in addition to timing. Frame targets
allocate 116 bytes per render pixel after the full-precision hit-buffer,
float16 post/history and character depth-attachment changes;
extra full-screen
textures can cost more than the shader arithmetic being optimized.

## Completion Record

Report the reproduced cause, code change, tested scenes/modes, console status,
image evidence, and before/after timing with limitations. Mark each result as
source-verified, build-verified, or runtime-verified. Do not claim Metal/macOS
validation from a Windows Cargo check, nor FPS improvements without measurements.

For coordinate/depth changes, also run `npm test` and the production-WGSL GPU
regressions at `/tests/planet-precision.html`; see `docs/world-precision.md`.

Latest ordinary Glass scheduling: `docs/glass-world-reaction.md` eager checkpoint supersedes0.5x timing. Pump admitted backlog after accepted reaction, not only RAF; queue publication read alongside surface validation, but all three gates precede commit. Same fixed1/120s/solver/shaders/256x144:58.333s simulation per58.885s wall (0.9906x),88-96renders/s, update median8.4ms vs14.7. Coupled host completion orders, pending-map failure/pagehide, pause/resume and bounded backlog covered;1613JS/build pass. Cursor review terminal timeout/empty/no paid retry; Codex Pasteur source review completed, coverage gaps addressed. Existing tab13 paused, clock stable; errors[]. NEXT controlled pour/spill/puddle and higher-resolution/performance, pressure/capillarybody/native open. No public game deployment/Telegram sends. Full goal active.

Latest GPU floor quadrature: `docs/liquid-floor-boundary-gpu.md`. Shared half-space voxel halo enumeration/hash uniqueness/rest volumes; failure retains publication, no particle readback.1631JS/build and13actualGPU cases/errors[]; full483glass868CPU/GPU samples,11.1ms host encode+queue NOTFPS. Candidate18axis/3million budget, local precision/absolute f32 halo, active-prefix clearing and compiler coordinates tested. Cursor d2a00156 completed234.89s/one shader; CodexSocrates host review closed, aliasing/f32 endpoint fixed. No live workers. Existing source4176/IAB2/tab14 retained. Next floor+glass weighted energy/CSR/GPUcount root coupling and cost, then wetting/film/conserved visible puddle. Scratch roughly73MB and staging too costly for120Hz ordinary use; not enabled. No native/public deployment/Telegram. Full original goal OPEN.

Latest GPU-counted floor-root integration: `docs/liquid-dynamic-boundary-count.md`. Immutable GPU counts feed CSR/weighted energy/kick, producer failure rejects physical root publication, inactive NaN tails ignored.1635JS/build,11actual dynamic GPU cases/errors[] and44legacyGPU/console[]; max floor-force error1.7711569292092316e-11N. Cursor e045d99f child implementation reviewed/integrated; Codex Carson coordinator review closed. No live workers. Source4176/IAB2/tab14 retained. Current dynamic path world-local/one substep, no posed glass or rigid reaction; caller freshness/retirement contracts remain. Next mixed glass+floor attribution then real pour/conserved visible puddle/wetting/cost/native. No Telegram/public deployment. Full original goal OPEN.

Latest mixed posed-glass/floor root: `docs/liquid-mixed-boundary-root.md`. GPU-counted active B feeds pose/energy/reaction; fixed glass-local prefix transforms and receives reaction, floor stays world-local and never contributes glass impulse directly. staticB metadata must match bodyCount. Borrowed staging outputs fenced by caller; immutable usage, alias/cleanup regressions.1648JS/build,9actual mixedGPU cases/errors[] and44legacyGPU/console[], forceerror<8e-10N/reaction<4e-13; poison inactive tails and failed producer preserve prior healthy publication. Cursor e77aad17 completed210.083s/four files/no violations; Codex Schrodinger review closed, mutable usage fixed. No live workers. Source4176/IAB2/tab14 retained. Next ordinary real-glass quadrature integration, full pour/conserved visible puddle/wetting/film/cost/native. Single-substep/freshness/retirement caller contracts remain. No Telegram/public deployment; original full goal OPEN.

Latest ordinary mixed boundary candidate: `docs/glass-scene-boundary-coupling.md`. Glass menu experimental glassBoundary=1 requires glassRigid=1; shared631glass quadrature +483fluid + GPUfloor count, separate contact/capillary snapshots merged once to f32 Jolt ABI; fenced boundary completion before commit. Actual startup256x144 inspected39-40renders/s, substantial dropped time. Full pour FAILS atstep396/3.3s:16522unique floor samples exceed16384, root rejects, all483particles retained/zero penetration,0.4302x simulation. Earlier8260>8192. This is diagnosed failure, not delivered water/performance. Next bounded local/analytic half-space energy equivalence, not further global capacity increases; optical puddle/volume/wetting/native open.1664JS/build/assembly,69finalfocused pass; Codex Hilbert two cleanup leaks fixed/regressed, Cursor8fa107a8 completed257.98s/three files/no violations. No live workers. Source4176/IAB2/tab14 ordinary Glass paused, reuse. No Telegram/public deployment, full goal OPEN.

Latest implicit finite-floor CPU force candidate: `docs/implicit-floor-force.md`, `engine/water/implicit-floor-force-reference.mjs`. Local queried densities preserve raw weighted fluid/glass gradients without a global floor list, including outward 8-epsilon CPU membership. Actual483fluid/631glass/868floor equivalence;64spills require29184explicit floor nodes but preserve local forces. Independent weighted complete-CSR oracle cross-checked against small all-pairs and frozen energy differences. Padded4h real GPU dependency required; strict4h/3h negative fixtures. 1681JS/zero failures/39.9306s and web build passed. Cursordbd7f071 completed 395.89s/two files/no violations; Codex Poincare derivation review closed, both findings addressed. No live workers/tests/builds. This is CPU proof, NOT GPU implementation or ordinary water/performance delivery; ordinary16384 producer still fails. Next shared GPU local-force implementation/rounding/root feedback, then full pour/optical puddle/cost/native. Existing4176/IAB2/tab14 untouched/paused. Full goal OPEN. No public deployment. User notification policy: never send Telegram diagnostics unless explicitly requested; retain genuine deployment notifications.

Latest implicit finite-floor GPU candidate: `docs/implicit-floor-gpu.md`. Shared numerical transplants,96B/eightstorage/fivepasses/local729queries per real. 15actualWebGPU/console[]/errors[] passed;483F/631glass and64spills with29184explicit floor, maxerror8.222e-10N.1695JS/40.429s before final constantdedup,14finalfocused after/build/Proassembly passed. Cursor5f6f85ff completed371.445s/threefiles/no violations. Codex Helmholtz review closed; allocationOOM, premature scratch, uniform cleanup retry all fixed/regressed. No live workers/tests/builds. All-real scans, no optimizedCSR or production root adoption yet; status2 is n*729 not offsets[n]. Next checked mass-kick proof specialization, posed glass root/reaction, then fullpour/optical/cost/native. Ordinary16384 producer unchanged and still fails. Existing4176/IAB2/tab14 GPUprobe retained, reuse. FullgoalOPEN, no public deploy or Telegram diagnostic. NormalHEAD/index preserved.

Implicit floor consumer/root checkpoint: docs/implicit-floor-root.md. Checked n*729 kick proof/no offsets binding, fixed weighted real counts, posed glass and existing root/reaction.15actual force/kick +9small rootGPU cases/errors[]/console[], bitwise rejected root/reaction zero.1705JS/build and Pro assembly passed. Cursor d8cb01ce completed103.358s/threefiles, Codex Heisenberg cleanup retry finding fixed with two regressions. OrdinaryGlass still old floor: next fixed631glass runtime/coherent floor and Jolt accepted reads then483pour/cadence. Optical/native/cost remain open. No Telegram/public deploy; full original goal OPEN. Existing4176 IAB2/tab14 implicit root retained; normalHEAD/index preserved.

Ordinary implicit floor checkpoint: docs/glass-implicit-floor-scene.md. Fixed mapped immutable631glass boundary, coherent floor, optin ordinary glassFloor=implicit with rigid/boundary.5s483Jolt pour passed; repeat10s surface fails4.89s/root0/particles retained/no belowfloor.0.28-0.29x; ordinary61-65renders/s256x144 but drops physics time/faint water.1714JS/42.194s/build/62focused/Proassembly pass. Cursor5d07427d completed171.411s/twofiles, Codex Anscombe COPY_DST finding fixed/re-reviewed. No release/puddle/volume/cost/native claim. Next indexed padded4h dependencies and sparse mass-aware extended spill surface, actual fullpour/cadence/visual. Existing4176/IAB2/tab14 ordinaryGlass paused, reuse. No live workers, no Telegram/public deploy. Full original goal OPEN; normalHEAD/index preserved.

Sparse coupled spill checkpoint: docs/glass-sparse-coupled-spill.md. Actual483Jolt10s sparseattempt fails5.9-6.06s/root0/surface5, particles retained/no belowfloor/console[],0.18-0.19x. Parent cleanup now retry-safe/preserves cause/fences uncertain submit; child cleanup limits remain. 1718JS/build/26focused/four independent failure regressions. Cursorb2721b03 review118.096s/no edits; Codex Lagrange source/focused review clear/closed. No default/optical/FPS/native/fullgoal acceptance, no Telegram/publicdeploy. Next mass-aware film/drop topology/zero-coarse joint gates and indexed force/padded4h. Source4176/IAB2/tab14 terminal sparsepour retained, reuse. No live jobs; normalHEAD/index preserved. Full original goal OPEN.

Assigned-volume film checkpoint: docs/liquid-film.md. CompactC2 normalized height/gradients, disjoint caller mass ownership, bounded32B GPU fourpass publication/frozen rollback. Wide residual arithmetic fixes483 cancellation with unchanged tolerance; displacement-before-division prevents intermediate slope overflow.15actualGPU/20focused/1740dirty worktree JS/build pass. Cursor94cac9bb220.268s/three allowed/no violations; Boyle CPU findings fixed, Singer source/focused and follow-up finding resolved; workers closed. Not ordinary puddle/fullpour/native/cost acceptance: old sparse483pour stillfails5.9s. Next ground/disjointmass assignment, normalizedglass clipping/occupied2Dfilm/rays/jointpublication and fullpour/cadence/native.4176/browser2/tab14 finalfilmprobe retained. No Telegram/publicdeploy; fullgoalOPEN; mainHEAD/index preserved. No live jobs. Local UI/Telegram edits remain separate/unpublished.

GPU bulk/film render ownership: docs/liquid-film-routing.md. Canonical48B ABI and compact original identities/count/assignedvolume/zero tails. Grounded/slow/footprintclear/precisionresolved eligibility; ambiguous staysbulk. Wholecapacityfrozenrollback inclraw malformedwords0/64. 15actualGPU/20focused/1760dirty-worktreeJS40.524s/build pass. Actual5s 483Jolt diagnostic459film/24bulk, massretained/bitwiseoracle,0.2189x; NOT visiblepuddle/topology/native/fullpour/cost acceptance. Cursor3a28aa3e247.021s/threeallowed/no violations; Dewey reviewed CPU/max/footprint/sourcepublication, identifiedfindings fixed, closed. NextGPUcompactcounts/topology/field and2Dfilm/rays/jointpose-revision publication/zero-bulk/clipping/fullpour/cadence/native. No CPU particle readbacks in ordinary render.4176/browser2/tab14 final5s coupled report retained/reuse. No live jobs; mainHEAD/index preserved; no Telegram/publicdeploy. FulloriginalgoalOPEN.

GPU compact bulk/film consumption: docs/liquid-film-bulk-consumption.md. Materializer validates ownership/records and keeps separate arrays. Counts16 rejection2 seals private sparse uniforms; independent consumer rejection, zero-bulk pose and full rollback.14 actualGPU capacity8192 cases/console[], 31 focused,1777 dirty-tree JS39.984s/build pass. Cursor10e2dfed260.354s three allowed files/no violations; Euclid read-only review clear, closed. No ordinary optical film/puddle/full-pour/native/FPS acceptance. Next occupied 2D film/ray interface and joint pose/revision/volume publication, then actual long483Jolt pour. MainHEAD/index preserved; no Telegram/public deploy. Full original goal OPEN; no live jobs/tests.4176/browser2/tab14 maxGPU retained.

Planar film support and indexed evaluation: docs/liquid-film-planar-support.md. Shared sparse planner mode2/single yplane, exacthalo/CSR/countword1;3D readers reject planar. CPU frozen index reuses full height/slopes;483samples12075 visits vs233289, not FPS.17actualGPU incl8192/483/budget fullrollback pass, console[].34focused/1791dirty-tree JS/build pass. Cursorfa359ad0 completed 208.446s/three allowed/no violations; Godel distantqueryfinding fixed, closed. Next GPU indexed film height/rays/clipping/joint pose-revision-volume publication, then actuallong483Jolt pour/cadence/native. Not visiblepuddle or ordinary spillfix. No live jobs/Telegram/publicdeploy; originalgoalOPEN. MainHEAD/index preserved;4176/browser2/tab14 maxplanar report retained.

Sparse GPU film field and exact coverage: docs/liquid-sparse-film-field.md. Shared numerical/support transplants,model4 nodes[H,dHdx,dHdz,0],pose/empty/fullrollback, bounded exact expected-pair binary searches; sorted IDs/status alone insufficient. Product residual mantissa splitting fixes fullsampler unequal-volume cancellation; 16fieldGPU/16fullfilmGPU/17bulkGPU allpass/console[].61focused/1811dirty-treeJS/build pass. Spatial coverage protected; same-revision buffers remain caller-owned immutable snapshots. Bilinear graph diagnostic uses actual f32 cell widths and duplicate-edge equality; 2mm483volumeerror0.0025%,8mm8192error1.46%,not clipped optical conservation. Cursorbc027475/8001f3bd completed with allowedfiles/no violations; Ohm findings fixed, Franklin optical-chain review closed. Next docs/liquid-film-optical-integration.md: ordinary consumer stillmodel3-only; separatemodel4 reader,union media/internalboundary suppression,derivatives of interpolatedH,jointpair pose-revision-volume/fullrollback, glass/floor clipping then real483Joltlongpour/cadence/native. No scene-default/public release/Telegram/goalcompletion. No livejobs/tests/builds;4176/browser2/tab14 field report retained/reuse. MainHEAD/index preserved; originalgoalOPEN.
