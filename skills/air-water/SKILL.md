---
name: air-water
description: "Implement Air volumetric particle liquids for movable glass vessels, large-water surface waves/storms, bathymetry, dielectric water/glass transport and Jolt coupling. Use for water-specific simulation and rendering, not generic rigid-body physics."
---

# Air Water

For root-gated capillary rigid impulse and snapshots read
`docs/liquid-rigid-reaction-integration.md` and `docs/liquid-rigid-feedback-queue.md`.
Version1 uses fixed solver-origin moment, not moving vessel center. Same-encoder
48B immutable capture, explicit submit/read and failure cancellation.44production
and3snapshot GPU cases;1551JS tests. Jolt application/pressure/contact/default/pour/native/FPS open.

For opt-in volume-weighted shared GPU energy inside fluid root read
`docs/liquid-weighted-gpu-contract.md`: per-entry layouts, fresh separate weights,
scaled arithmetic and whole-root rollback;34actualWebGPU cases. Ordinary scene
authoring, pressure/Jolt/pour/native/cost remain open.

For disjoint thin-glass volume authoring and split-invariant weighted CPU
energy read `docs/glass-boundary-quadrature.md` and
`docs/liquid-weighted-boundary-energy.md`. Separate volume weights, not geometry.w;
23focused CPU tests. Coarse kernel error, weighted GPU/pressure/Jolt/pour/cost open.

For GPU rigid body-local boundary samples from the frozen substep vessel read
`docs/liquid-boundary-pose.md`: shared contact rotation, stationary floor,
STORAGE-only authored inputs and sticky root rejection;21actualWebGPU cases.
Thin-wall volume, Jolt reaction, puddle/native/cost remain open.

For indexed boundary energy in the actual fluid root transaction read
`docs/liquid-boundary-fluid-chain.md`: fresh F/B, pressure mass and whole-frame
rollback;15actualGPU cases. Diagnostic candidate N is not a Jolt impulse.
Scene quadrature/puddle/native/FPS gates remain open.

For force-N mass kick and production root-publication evidence read
`docs/liquid-boundary-mass-kick.md`. Mass comes from pressure authoring, never
geometry w;18actualGPU cases do not close moving-wall/gameplay/puddle gates.

For current64B static spatial execution, membership, block prefixes and timing read
`docs/liquid-boundary-static-spatial.md`. Native builder/gameplay coupling
remain open; cache directory only, all forces stay fresh and failures reject whole.

For static boundary topology reuse, bitwise stale-wall rejection and cost read
`docs/liquid-boundary-neighbors-gpu.md`. Native builder/gameplay coupling
and real-time performance remain open; reuse topology, never frozen forces.

For GPU-only spatial CSR, full rollback and measured force-chain cost read
`docs/liquid-boundary-neighbors-gpu.md`. Native builder/gameplay coupling
and real-time performance remain open; do not rebuild static floors per step.

For force-N RHI ownership, indexed Vulkan readback and matched GPU timing
read `docs/liquid-boundary-force-rhi.md`. Native gameplay, GPU-resident
neighborhoods, mass-aware coupling and wetting remain open.

For indexed full-floor WebGPU forces, frozen f32 CSR admission and actual
33-case readback evidence read `docs/liquid-boundary-csr-gpu.md`. Numerical
acceptance is not native parity, realtime neighbor construction or wetting.

For volumetric floor quadrature, returned-coordinate precision and complete
spatial energy CSR read `docs/liquid-floor-boundary.md`. The captured483F+
51321B CPU force/reaction witness is staging evidence, not GPU wetting or a
visible puddle. Preserve all particles, full neighbor rows and frozen topology;
do not upload f64 membership as if it proved f32 shader completeness.

For analytic isolated subcell geometry read `docs/liquid-analytic-drops.md`.
Shared CPU/WGSL cap inversion preserves packed particle volume above the floor;
below-floor centers reject. Component eligibility must separate complete kernel
supports and contact-adjusted balls; mass/radius identity and pair budget are
mandatory. Actual93GPUcases/3finite negatives pass, not renderer/merged-film/
glass-clipping/pour/native acceptance. Do not activate overlapping particle balls
as the whole fluid or double-count them with the coarse field.

Current sparse runtime/optics: read `docs/liquid-sparse-runtime.md` and
`docs/liquid-subcell-resolution.md`. Scene hookup is explicit glassSurface=sparse,
not the default/public mode. Submitted resources require confirmed fences;
failed initialization transfers retryable error.retireResources ownership.
Guarded sorted-directory range pruning has matched actual GPU byte-identical
images and about2.1x optical-pass speedup at96x96; this is not gameplay FPS.
Preflight subnormal operands and extreme values BEFORE arithmetic, preserve
uncertainty/full scans outside that domain. Standalone readers validate all tiles.
Analytic cap witness proves authored8mm lattice can erase a complete isolated
drop. Smaller pitch alone is not volume acceptance; no arbitrary iso/radius bump.
Actual persistent puddle/mass/native/performance quality remains incomplete.

For sparse GPU intersections read `docs/liquid-sparse-gpu-rays.md`.
Use tile AABB/DDA and segment-local trilinear cubics, not SDF steps; stop
ordered later cells after the nearest hit but exclude remaining unordered tiles.
Validate publication directory before binary samples; exact seam planes matter.
Invalid/exhausted is not air. Actual16GPUcases include direct reconstructed-buffer
consumption; scene wiring, mass-aware spills, native and frame-time remain open.

For sparse CPU ray intersections read `docs/liquid-sparse-rays.md`.
Share `sparse-publication.mjs` admission with volume; solve segment-local
trilinear cubics, not SDF steps. Exact dyadic zero checks guard cancelled
tangent terms. Unrepresentable spans and unresolved roots are not empty air.
The CPU oracle is not a GPU reader or visible-water/performance delivery.

For the sparse occupied-volume oracle read `docs/liquid-sparse-volume.md`.
Use one directed global budget, joint floor/glass classification and exact
f32 integer-lattice conversion. Snapshot cell producers; reject impossible
publication counters and face/edge/corner seams. Actual spill upper bound20.66%
rejects the mass window; all five enclosures remain unconverged. This CPU
oracle is offline, not gameplay FPS or visible-puddle/native acceptance.

For the raw sparse geometric GPU candidate read `docs/liquid-sparse-geometric.md`.
The shared compensated core, global lattice and coherent topology/pose publication
pass13 actual browser GPU cases and real-pour reconstruction. Require matching
planParameters and allocation OOM handling; serialize/fence caller-owned work.
This is NOT conserved volume, sparse ray rendering, visible puddles or native
acceptance. The volume candidate is now integrated; read the next contract.


For current explicit capillary coupling and GPU sparse planning read
`docs/liquid-capillary-runtime.md`, `docs/liquid-sparse-support.md` and
`docs/liquid-sparse-gpu.md`. Sparse `plan` is topology, not a scalar field:
18 actual browser GPU cases and the real pour validate CSR/publication only.
GPU reconstruction/reader, visible puddle/mass and native execution remain open.
Use exact support sums and corrected integer lattice limits; preserve populated
rollback and serial validation before parallel publication. Do not equate
CPU reference, shader compilation, topology or green CI with visible water.

For the shared authored glass seed and fluid-to-field owner read
docs/glass-liquid-runtime.md. Renderer pose/clock comes from surface headers4..6,
not the latest physics handle; field failure freezes that coherent render pair.
Binding8 is optional read-only 48B vessel input (eight storage bindings total).
Reject collision packets whose f32 geometry differs from rendered dimensions.
Failed GPU fences retain resources until confirmed completion/device loss.
This runtime still lacks host controls, renderer hookup and a usable menu scene.

For volumetric ray interfaces read docs/water-liquid-interface.md. Shared
ray-liquid.js uses cell DDA and segment-local trilinear cubics; never replace
that with fixed steps or broad residual-tolerance hits. Outward normals follow
the scalar's geometric derivative. Invalid/unresolved and budget exhaustion are
not misses: nonbinary grazing precision refinement is still a delivery gate.
Native numerical probes do not prove active renderer/scene/optical integration.

For small-volume surface reconstruction read docs/water-liquid-surface.md.
Use the shared liquid-surface.wgsl and rhi/liquid-surface-gpu.mjs directly from
committed GPU particles, not particle-ball rendering or full readback. Authenticate
specs, reject adjacent f32 node collapse and kernel/aggregate overflow; preserve
full frozen field extent on failure even if node controls are malformed. Handles
are live, completion is not shader acceptance, and failed fence queries retain
submitted resources. The fourteen Vulkan numerical witnesses do not deliver a
glass scene, spill domains or validated optical/performance quality.

For combined GPU PBF/contact, read docs/water-fluid-gpu.md and use the persistent
owner rhi/liquid-fluid-gpu.mjs, not chained independently publishing owners.
One substep commits or rolls back particles, vessel pose and compensated clock
together. Validate the actual final vessel commit group before ANY publication.
The 48-byte vessel state is local position, normalized quaternion and clock pair;
packLiquidVesselState rejects global coordinates and invalid pose/time values.
Clock TwoSum requires atomic bit round-trips in status padding 56..63 to prevent
WGSL reassociation; preserve both addition residuals. Actual Vulkan caught lost
clock progress in an arithmetic-only implementation. Sequence diagnostics use
the preceding actual GPU clock, not a differently rounded CPU trajectory.
Status is 528 bytes, with density/motion subranges at 256/512 bytes. Fold failure
before resetting stages; density correction must pass static-pose CCD. Handles
are live resources, not snapshots or solver-success flags. Normal stepping never
reads the full particle population back. Adaptive retry/budget handling, reconstructed
surface and usable glass scene remain delivery gates, not completed features.

stepFrame accepts 1..16 authored continuous packets and optional root WGSL.
Substeps write private working state; clear failure once and validate root
bindings before one publication. Never use the last dt as a root pause test.
Read docs/water-fluid-gpu.md for the 12 actual composed Vulkan root witnesses.
Require GPU input/output particle snapshots for exact pause/rollback, independent
CPU comparison of successful early substeps even when the root later fails,
bounded compensated clock representation/progress and GPU-written density visit
counters after injected failure. Zero flags alone are not execution evidence.
Aggregate counter overflow saturates and rejects; do not permit u32 wraparound.
These diagnostics do not prove adaptive retries, global budgets, arbitrary
stability, a reconstructed surface or a playable scene. Prioritize the usable
glass scene and continuous surface over further isolated foundation milestones.

Read `docs/water-system-contract.md` before implementing water. It preserves
the two required modes, glass controls, optical media and acceptance gates.
Read `skills/feature-map.md` for current implementation/evidence; a contract is
not a completed solver. Keep candidate work explicitly separated from main.
The user permits a dedicated water subagent for independent conservation,
moving-boundary, wave/depth or optical-medium checks. Prefer Cursor for bounded
implementation and start with one additional specialist on disjoint work;
follow `skills/air-agent-workflow/SKILL.md` for cost and agent lifecycle.

`engine/water/vessel.mjs` is the CPU moving-boundary reference: finite annular
walls and solid bottom, open mouth, signed glass distance, oriented fluid-side
normal and wall velocity `linear + angular cross radius`. Pose intents use
meters/second and radians/second; world origins subtract in double precision.
`tests/water-vessel.test.mjs` covers walls/mouth, tilt, translated coordinates,
velocity and invalid/paused updates. This is not a PBF solver, rendered glass
or connected keyboard/mouse scene. Wire those separately before acceptance.

`engine/water/basin.js` generates a bounded local-meter island/lake mesh and
triangle-consistent height/depth samples (default512m patch,210m lake radius,
12m water depth). Reject out-of-bounds samples rather than extrapolating a
nonexistent floor. `engine/physics/water-terrain.js` builds an owned WASM Jolt
static mesh from that data; construction settings/results/POD temporaries are
released after body handoff. See `docs/water-basin-foundation.md` for evidence.
No game scene/planet masking or native MeshShape adapter is connected yet.

## Required Boundaries

- Small volumes: all-liquid particle simulation, moving hollow vessels,
  conservation, spill/pour and actual free surface. Do not substitute a tilted
  water plane or independent ballistic dots for the requested liquid solver.
- Large bodies: surface/depth-aware waves, shoreline, wind/storm, foam/spray;
  do not simulate the entire sea as a full-volume particle system.
- Simulation belongs to the gameplay engine. Jolt handles rigid bodies;
  shared GPU compute implements the fluid, through RHI adapters. Renderer
  consumes surface/medium data. Scenes and interactions belong to the game.
  Shared compute access must work without a rendered frame; a GPU physics
  shader is not automatically a render pass. Define resource ownership/barriers
  and synchronization rather than making physics depend on the camera loop.
- Common inputs specify meters, seconds, density, particle spacing, absorption
  units, anchors and transform velocities. Keep local GPU/solver coordinates
  precise on the planet. Do not duplicate scene/simulation logic by platform.

## Fragile Implementation Points

Neighbor searches must be spatially indexed, not all-pairs. Budget particles,
iterations/substeps, buffers and synchronization; measure solver separately
from reconstruction/transport. Do not infer cost from particle count alone.
Motion of vessel walls must enter contact velocities, not only positions.
Preserve displaced/spilled mass; numerical stabilization must not erase water.

One water material/transport contract serves both modes. Trace air/glass/water
interfaces with thickness, refraction, Fresnel/TIR and path-length attenuation.
Reconstruct particle surfaces rather than rendering the bulk fluid as opaque
spheres. Caustics must derive from refracted light with receiver/energy checks.

Bathymetry must affect planet ray intersections and Jolt/manual surface
corrections together. A flat/spherical hidden collider will block bottom walking
even when a render mesh appears submerged. Water itself is not a solid floor.

For related work read air-light-transport for rays/media, air-physics for Jolt
lifetime/contact ownership, air-render-architecture for compute ABI and
air-render-validation before claiming visual/performance acceptance.

For live capillary GPU-to-Jolt application read `docs/liquid-jolt-feedback.md`: fixed-origin moment to actual COM, owner/body/frame epochs, exactly-once and fault poisoning.44GPU cases include10 actual-Jolt applications. Ordinary hollow glass, pressure/CCD, rigid interleaving, pouring/puddle/native/FPS remain open.

For dynamic hollow glass and bottom-origin grab controls read `docs/glass-vessel-jolt.md`: density-bearing compound bottom/annular convex sectors, actual COM, native-pointer/f32/phase guards and retryable detached cleanup.44GPU cases include10 compound applications and real-Jolt grab/release witness. Faceted shape differs from analytic SDF; ordinary scene pressure/CCD/interleaving/pour/puddle/native/FPS remain open.

For ordinary Glass experimental Jolt trajectory read `docs/glass-rigid-frame.md`: dedicated micro-scale world, actual speculative StateRecorder steps, private packet integrity and GPU clock/pose before commit. Menu toggle and mouse control verified past80simulationseconds at256x144/52-54completed renders/s. One-way body motion only; pressure/CCD/interleaving/pour/puddle/volume/native/FPS remain open.

For shared glass per-event opposite delta-v/fixed-origin moments and post-CCD terminal-velocity reconstruction read `docs/glass-contact-reaction.md`. Private prediction snapshots precede density; constrained displacement/dt is added once. Radial shortcut precision uses participating x/z, descending bottom candidates also y, never unused vessel height; unsafe shortcuts fall back to bounded SDF with unchanged tolerance/budgets. Actual14contact/44transaction GPU cases and1581JS tests pass. Reaction fields are NOT yet published to Jolt; pressure attribution/interleaving/pour/puddle/visible volume/native runtime/finalFPS remain open.

Production contact J/K export: `docs/liquid-contact-reaction-export.md`. Shared WGSL specialization and opt-in root transaction export mass-scaled initialCCD/terminal-projection impulses and fixed-origin moments,32B per particle. Working clear once/frame, additive substeps, rejected root zeros all active records. Actual12GPU cases,44legacy transaction cases and1587JS tests/build/assembly pass. Latest-only/count-governed output is not an immutable Jolt snapshot. Pressure/reduction/immutable capture/Jolt interleaving/ordinary scene/pour/puddle/native/FPS remain open.

Production contact reduction/immutable feedback: `docs/liquid-contact-impulse.md`. Shared WGSL with pre-root overflow rejection, post-root same-encoder48B capture and isolated actual hollowJolt application. Contact/capillary require distinct queues. Actual20GPU/Jolt cases plus44legacyGPU,1592JS/build/assembly pass. Pressure/ordinary interleaving/pour/puddle/native/FPS open.

Weighted density-constraint reaction: `docs/liquid-density-contact-reaction.md`. Residual pseudo-time weights, mass/physicalDt, glass-only fixed-origin J/K; production root and11actualGPU cases,1597JS/build pass. Direct encode preallocation coefficient guard reviewed/fixed. DensityConstraint opt-in, not continuum pressure, ordinary Jolt interleaving/pour/puddle/native/FPS remain open. No public game release. Do not repeat Telegram diagnostic sends after confirmed recovery.

Ordinary Glass opt-in contact coupling: `docs/glass-world-reaction.md`. One Jolt substep -> accepted root/surface and immutable48B contact/density J/K -> actual body reaction -> next step. Per-step chronology and retryable dependency-ordered cleanup; real WASM removal/destruction faults covered. Cursor implementation and independent Codex source review completed. Full1602JS/build pass; actual ordinary WebGPU/Jolt nonzero impulse and mouse grab, no console errors.256x144 about60renders/s but0.5x simulation speed (host update median14.7/p9516.7ms). NEXT scheduling/solver cost preserving reaction order; pressure/capillarybody/pour/puddles/volume/native open. No public game deployment or Telegram diagnostic sends. Full goal active.

Latest ordinary Glass scheduling: `docs/glass-world-reaction.md` eager checkpoint supersedes0.5x timing. Pump admitted backlog after accepted reaction, not only RAF; queue publication read alongside surface validation, but all three gates precede commit. Same fixed1/120s/solver/shaders/256x144:58.333s simulation per58.885s wall (0.9906x),88-96renders/s, update median8.4ms vs14.7. Coupled host completion orders, pending-map failure/pagehide, pause/resume and bounded backlog covered;1613JS/build pass. Cursor review terminal timeout/empty/no paid retry; Codex Pasteur source review completed, coverage gaps addressed. Existing tab13 paused, clock stable; errors[]. NEXT controlled pour/spill/puddle and higher-resolution/performance, pressure/capillarybody/native open. No public game deployment/Telegram sends. Full goal active.

Latest coupled pour: `docs/glass-coupled-pour.md`. Active grab uses real support force on dynamic body; actual gravity snapshot is shared with liquid. Planner/packet use identical normalized quaternion arc, exact committed f32 words and unchanged tolerance. Cleanup attempts all vectors/retains primary error.1626JS/build pass. Actual browser lift0.09m/turn89.96deg,483finite particles retained,459floor contacts/no penetration; surface rejection step573/4.775s (root0/surface1), dense budget exhausted, console[]. Not visible-volume/puddle/FPS/native acceptance. Cursor547757c9 diagnostic completed; CodexParfit review completed/closed, findings fixed. Existing source4176/IAB2/tab14 retained. No live jobs/Telegram/public deploy. NEXT bounded spill representation plus cohesion/wetting/conservation. Full original goal OPEN.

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

Planar film ray candidate: docs/liquid-film-ray.md. Separate model4/bilinear H normals, half-open stationary seams, dry/tangent/corner misses/exposed wall boundaries; 14actualGPU groups each standalone/accepted/rejected guard pass, independent CPU oracle. Cursor c1aaf26d completed351.196s/twofiles/no violations; Codex Mencius findings fixed/closed. FullJS/build pass, logs .air-agents/liquid-film-ray-{test,build}-20261005.log. No ordinary loader/runtime/view/joint adoption, visual puddle/long483Joltpour/cadence/native acceptance or public deploy/Telegram. NEXT docs/liquid-film-optical-integration.md union media/internalboundary/ownercontinuation+jointpose-clock-revision-mass/fullrollback then clipping and actual pour. Goal active, no liveworker/test/build.4176/browser2/tab14 reused.

Exact implicit floor witness optimization: docs/liquid-floor-witness-performance.md. Same closedBall, exhaustive fallback, prior all-input validation, unchanged force order/rollback. 15actualGPU force checks and local1200step10s483Joltfilm pour pass, no GPU errors. Measured40.2381s/0.248521x versus about87.7s/0.113977x; not realtime/FPS delivery. Codex Archimedes source review no findings, closed. Cursor parent-tests job f86f3605 timed_out420.908s, candidate salvaged locally,2early-input defects fixed/11tests pass; paired runtime/test wiring remains main-tree WIP, not included in this checkpoint. FullJS/build pass. Native plainCargo blocked by missing cmake PATH. Next preserve exact CSR coverage while parallelizing serial film preparation, then optical/visual/volume/native gates. Goal active. No public deploy or Telegram diagnostics; normal HEAD/index preserved.

Parallel exact film admission: docs/liquid-film-parallel-admission.md. Eight separately ordered passes, per-tile/per-deposit checks, temporary exact pair count/reset, unchanged kernel/pitch/fullrollback. 16actualGPU field and17paired cases plus2optical rays/render pass; local1200step10s483Joltpour completes32.7554s/0.305293x versus40.2381s/0.248521x; not realtime/gameFPS/public/native delivery. Error-mask combinations may differ on multiply malformed inputs, admission preserved. Cursor ad20f4bb completed110.57s/oneallowedfile/no violations, coordinator corrected tile-vs-membership assertion. Codex Lovelace no acceptance/rollback findings, closed. FullJS/build pass. Next sparse enumeration/floor density/pair-directory checks, then optical/visual/clippedvolume/native acceptance. Paired runtime wiring remains main-tree WIP, not included here. Goal active, no liveworkers/public deploy/Telegram. Normal HEAD/index preserved.
