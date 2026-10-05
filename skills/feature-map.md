# Air Feature And Implementation Map

Repository-relative routing map, updated 2026-10-02. Not a declaration of full
parity: main contains WIP and isolated candidates require reviewed integration.
Recheck current sources and evidence when resuming a feature.

| Feature | Implementation / Method | Evidence / Boundary |
| --- | --- | --- |
| Floor solid quadrature and spatial energy staging | Returned-f64 voxel halo; full grid/CSR without512neighbor cap; independent frozen energy/force fixture | `docs/liquid-floor-boundary.md`; actual483F+51321B, no GPU/runtime wetting/puddle acceptance |
| Indexed full-floor force execution | Frozen-f32 CSR, four-pass force-N RHI and same-source Vulkan probe | `docs/liquid-boundary-force-rhi.md`;33WebGPU/32Vulkan cases, GPU-only median1.64ms; no gameplay wetting/puddle/FPS acceptance |
| Static spatial boundary execution | Cached B directory, fresh F sort, shared heap and guarded block prefix | `docs/liquid-boundary-static-spatial.md`;46actualGPU cases incl65536, matched persistent28.1to10.3ms; no gameplay/native acceptance |
| Boundary mass-aware velocity kick | Explicit pressure mass, private candidate/publication, sticky root status | `docs/liquid-boundary-mass-kick.md`;18actualGPU force/kick/root cases; not moving-wall pressure/gameplay or native acceptance |
| Boundary energy in production fluid transaction | Fresh private GPU F/B, indexed N and pressure-mass kick before CCD, sticky whole-frame rollback | `docs/liquid-boundary-fluid-chain.md`;15actualWebGPU cases incl300floor voxels, true second-step CSR overflow, empty/resume; candidate N not Jolt impulse; geometry authoring/puddle/native/FPS open |
| Moving authored solid samples | GPU rigid pose from frozen vessel before boundary energy, unchanged stationary floor, shared contact rotation | `docs/liquid-boundary-pose.md`;21actualWebGPU cases; STORAGE-only input and root rollback; thin-glass volume/Jolt/puddle/native/cost open |
| Thin-glass quadrature and weighted energy | Exact disjoint cylindrical volume partition, per-cell weights, split-invariant CPU energy gradient | `docs/glass-boundary-quadrature.md`, `docs/liquid-weighted-boundary-energy.md`;23focused CPU tests; coarse kernel error retained; weightedGPU/pressure/Jolt/pour/native/cost open |
| Weighted solid-volume GPU forces | Shared indexed specialization, per-entry bindings, fresh separate scalar F/B weights inside physical root | `docs/liquid-weighted-gpu-contract.md`;34actualWebGPU cases incl359sample6cm cup, late failure and scaled arithmetic; ordinary authoring/pressure/Jolt/pour/native/cost open |
| Root-gated rigid capillary impulse | Shared body-prefix reduction, fixed-origin moment, same-encoder48B snapshot and guarded actual-Jolt application | `docs/liquid-rigid-reaction-integration.md`, `docs/liquid-rigid-feedback-queue.md`, `docs/liquid-jolt-feedback.md`;44GPU cases/10Jolt applications and3snapshot cases; pressure/contact/default/pour/native/FPS open |
| Static boundary topology cache | GPU-copied prior graph and bitwise solid snapshot, fresh fluid edges/forces | `docs/liquid-boundary-neighbors-gpu.md`;37GPU cases including movedF/staleB;41-47ms still too slow for gameplay |
| GPU boundary neighborhoods | Cell sort, complete CSR,27-cell heap merge, guarded force consumption | `docs/liquid-boundary-neighbors-gpu.md`;31actualWebGPU cases/51804capture;58ms chain remains too slow for game substeps |
| Engine layers | Renderer/video settings; gameplay/Jolt; world/geography/bodies; authored game/scenes/assets; separate host/RHI adapters | `docs/engine-layer-contract.md`; target boundaries, migration not complete |
| Geographic terrain mesh | Numeric Terrarium decode, half-pixel sampling, height-anchored f64 curved local grid and triangle-height queries | `docs/terrain-mesh-foundation.md`; 24 mesh/cooker/regional tests, real offline cook; no game/GPU/native wiring |
| Terrain runtime consumer | Bounded cooked-grid load, exact height/normal, f64 frame transforms, XZ DDA ray/triangle traversal | `docs/terrain-runtime-patch.md`; seven CPU tests, exhaustive ray reference, actual DEM/Jolt component probes; no live scene/GPU wiring |
| Water | Small-volume particle fluid and large-body surface waves; common dielectric optics, bathymetry and Jolt coupling | `air-water/SKILL.md`, `docs/water-system-contract.md`; requested, not implemented/accepted |
| Moving vessel boundary | `engine/water/vessel.mjs`; finite open cylinder glass SDF, pose and angular/linear wall velocity | `tests/water-vessel.test.mjs`; CPU reference only, no fluid/render/UI integration |
| Lake basin foundation | `engine/water/basin.js`, `engine/physics/water-terrain.js`; one local triangle mesh for depth and Jolt static ground | `docs/water-basin-foundation.md`; WASM component tests, not a connected planet scene/native terrain |
| Shared shaders | WGSL chunks in `shaders/webgpu/ray-pass-manifest.js`; native assembler/build consume them | Assembly is not GPU validation |
| Backends | Browser WebGPU; native wgpu 24 Vulkan/Metal portability | No implemented WebGL fallback or MetalFX; `docs/native-render-mode-gap.md` |
| Pro ray transport | Trace/G-buffer, direct and secondary effects, atmosphere, resolve/output | Manifest plus actual callers in `native/src/gfx/pro.rs` |
| Path mode | Sampling PDFs, throughput and actual bounce loops determine capability | `ray-shading.js`, `ray-indirect-entry.js`; UI name alone is insufficient |
| Single-source scenes | Browser factories exported as Rust by `native/tools/export-scenes.mjs` | `tests/native-scenes.test.mjs` |
| Lab/Earth/orbit | Spawn, settings, sun/sky, physics identity in `engine/` and `native/src/scene/` | Three native scene paths exist, full parity still open |
| Planet precision | f64 CPU globals, local GPU/Jolt origins, full-precision metric hits | `docs/world-precision.md`; planet/orbital GPU precision pages |
| Orbital torus | `engine/ring.js`, `native/src/scene/ring.rs`; hollow glass, near/far representations | 200 km centerline altitude, 250 m tube diameter, ribs 100 m; media/coverage gates remain |
| Physics | Real Jolt WASM/native, local anchors, native radial gravity and convex shell compounds | `air-physics/SKILL.md`; `docs/native-jolt-integration.md` |
| Contact bounce | Explicit roles, Added/Persisted live pair coefficients, support-normal gating | `docs/restitution-contact-gates.md`; browser shell WASM gates in `docs/browser-jolt-orbital-shell.md` |
| Camera/controls | `engine/camera.js`, `native/src/camera.rs`; basis, free yaw/Shift roll, follow collision | Camera/ring-camera reference tests |
| Character import | `tools/character-cook.mjs`, `native/src/character/`; UV/material inventory and portable data | Material/cook tests, not filename guesses |
| Skinning | `engine/character/skinning.mjs`; prepared CPU pose and native pose path | Skinning/reference tests; preserve full mesh |
| Character direction | Local -Z forward, right/up/-forward basis, shortest-arc exponential turn | Facing/turning tests, including exact reversal |
| Visor/material | Dark AND smooth classification, dielectric Fresnel, UV-handed tangent basis | Material/reflection tests; no forced metal reflection floor |
| Mesh performance | Scalar foot-axis projection, no per-vertex world-object allocations | `docs/web-character-cpu-2026-10-02.md`; Node timing is not browser FPS |
| Character occlusion | Raster projection/winding and ray metric depth agreement | Projection tests; `rhi/character-pass.js` |
| Shadows | Analytic emitter visibility, mesh/BVH and projected paths are distinct | All-light finite-emitter posed-mesh acceptance still open; `docs/aa-resolve-review-notes.md` |
| Reflections/glass | Fresnel, medium boundaries, secondary-hit material/normal data | `air-light-transport/SKILL.md`; glass/specular/glossy passes |
| Atmosphere | Float32 metric distance, radial planet frame, sun occlusion separate from exposure | Atmosphere entry pass, native atmosphere probe/contracts |
| DOF/bokeh | Lens modes, CoC, focus and depth-aware silhouettes | `ray-lens.js`, post, DOF stability probe |
| Motion blur | Projected object/camera displacement in render pixels, centered shutter, linear HDR | `docs/motion-vector-contract.md`; energy/reference acceptance still open |
| History/frame generation | Presented-history ownership, cut/reset and view rectangle contracts | `engine/game/motion-history.js`; same-pixel blend is not full reprojection |
| Exposure/display | Linear scene/post/history; final shared blit transfers once | Native color/presentation and motion-HDR contracts |
| AA | Subpixel geometry coverage separate from texture filtering | `docs/antialiasing-audit-2026-10-01.md`; complete accepted solution open |
| Texture mips | Shared footprint foundation; secondary cones/mip candidates | `docs/mip-runtime-review-2026-10-01.md`; candidates not production acceptance |
| Performance | CPU/character subset, GPU pass timing, scene renders vs presentation | `docs/frame-performance.md`; fixed settings, median/tails |
| Native diagnostics | Deterministic motion phases, readbacks, solver execution snapshots | `native/src/motion_diagnostic.rs`; readback latency is not FPS |
| LAN WebGPU | HTTPS secure context, trusted certificate and LAN bind | `docs/lan-webgpu.md`; PC HTTP 200 does not prove Mac reachability |
| Delegation | One bounded Cursor worker, isolated snapshots, reviewed integration | `docs/agent-workflow.md`, `tools/air-agents.mjs` |

## Maintenance

World/geospatial: `engine/world.js` now has spherical/WGS84 explicit forward/
inverse, GPS-field conversion and local ENU. `air-geospatial/SKILL.md` and
`docs/world-geospatial.md` preserve permanent-assets streaming requirements and
future Sun/Moon frames. CPU tests pass; native runtime, actual streamed relief,
photo mosaics and orbital ephemerides remain open.
New-task delegation: `air-agent-workflow/SKILL.md` applies the user's economical
one-Cursor-worker workflow to new workspace tasks, not only the original goal.
Offline terrain assets: `tools/download-terrain.mjs` and `docs/offline-terrain.md`;
5461Terrarium tiles plus NOAA ETOPO global60s/polar/bathymetry source downloaded
into persistent assets/world/terrain, about769MB. Transfer/resume/PNG integrity
verified; full191working-tree tests pass. No active relief geometry or detail
photo streaming/native geospatial runtime acceptance yet.

Route graphics resources to air-render-architecture, transport to
air-light-transport, optical/temporal reconstruction to air-temporal-camera,
assets/pose to air-character-rendering, scenes/coordinates to air-world-scenes,
solver policy to air-physics and runtime evidence to air-render-validation.
Record reusable contracts in the skill and detailed measurements/failures in
linked docs. Keep failed approaches when they materially change the next decision.
Do not promote candidates from worker summaries. The full acceptance checklist
remains `docs/platform-parity-goal.md`, not a narrowed subset of this map.

### Feature Knowledge Contract

For each implemented or changed feature, maintain the following in its routed
skill or a linked repository reference. Keep this map as the discovery index,
not a second copy of implementation details.

- Source of truth: entrypoints, shared data/shader contracts and platform adapters.
- Method: the actual algorithm and why it was chosen; distinguish alternatives
  exposed in settings from methods that really execute.
- Invariants: units, coordinate frames, precision, ownership/lifetime, buffer
  layout and ordering where they affect correctness.
- Verification: reproducible command or scene/settings, expected observable
  result, and whether evidence covers assembly, compilation, GPU execution,
  visual correctness or performance. Include the tested revision/date.
- Limits: browser/native differences, unsupported cases, unfinished acceptance
  gates and failed approaches that would otherwise be repeated.

Promote verified worker discoveries from ignored worktrees into tracked skills
or references before closing the corresponding milestone. A chat message or
worker report alone is not maintained project knowledge. Preserve unverified
findings as candidates, not facts. Recheck stale evidence against current code.
Feature changes should update the corresponding map row and routed knowledge
in the same milestone; documentation must not claim completion ahead of tests.
| Hollow glass rigid body and grab | Dynamic compound disk/annular sectors, actual mass/inertia, bottom-origin controls and retryable detached cleanup | `docs/glass-vessel-jolt.md`; real-WASM contacts and44GPU cases/10compound applications/control witness; faceted SDF agreement/scene/native/pour/FPS open |
| Ordinary glass rigid trajectory | Dedicated micro-scale Jolt world, speculative StateRecorder frames, actual GPU pose/clock and menu toggle | `docs/glass-rigid-frame.md`; actual ordinary menu/mouse scene past80simseconds; one-way only, pressure/CCD/interleaving/pour/puddle/volume/native/FPS open |
| Glass contact reaction and terminal CCD velocity | Per-event opposite delta-v/fixed-origin moment, immutable post-CCD snapshots, radial precision repair | `docs/glass-contact-reaction.md`;14contact/44transaction actualGPU cases; pressure/Jolt/interleaving/pour/puddle/volume/native/FPS open |
| Production contact J/K export | Physical mass, initialCCD+terminalprojection, root-gated32B particle records | `docs/liquid-contact-reaction-export.md`;12actualGPU cases; pressure/reduction/immutable Jolt feedback/ordinary scene/native/FPS open |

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
