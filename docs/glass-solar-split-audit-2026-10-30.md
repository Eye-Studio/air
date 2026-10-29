# Glass Solar Compilation Boundary Audit

Status: read-only decomposition, NOT implemented or performance accepted.
Historical audit status above; the subsequent defaultOFF implementation and
actual checks are in docs/glass-solar-visibility-2026-10-30.md. Driver timing,
full-scene performance and promotion are still open.
Codex specialist Russell inspected Git source pinned to clean d2145d7c,
excluding development-only experiments. The snapshot folder is not a separate
Git checkout: `git rev-parse HEAD` there resolves the parent development repo,
not the tested source revision. Use the release receipt and blob verification.
No paid Cursor dispatch (provider breaker), builds or GPU work by this worker.

## Existing Reachable Work

`shaders/webgpu/ray-glass-transport-builder.js`: glassMain reaches
continuationSolarLight -> glassSolarShade -> shadeSolarInternal. Opaque solar
lighting includes directionalShadow (boxes/spheres/character/body traversal),
sunAtmosphereColor -> opticalDepthToSun. MISS instead reaches getSkyColor,
whose 12-sample atmosphere integration nests optical depth/body queries.
Sources: ray-lighting-stage-builder.js, ray-shadow-directional.js,
ray-atmosphere.js, ray-ambient.js, ray-sky.js. Global-relief scalar queries
already use intersectGravityBodyDistanceHit without normal reconstruction;
do not propose removing normals again. Existing optional glassSkyStage already
separates MISS sky; this audit is NOT another sky split proposal.

Actual preceding ground run observed glassSolarLighting114.119s; the reachable
source establishes complexity, not a measured attribution of driver time.

## Proposed Exact Value Boundary

Add glassSolarVisibility immediately before glassSolarLighting, reusing the
existing Direct directionalShadow return-value separation from
ray-lighting-stage-builder.js. Producer consumes immutable scene plus existing
leaf ro/rd/Hit/fullShade/useShaded and writes only dimensionless solarVisibility.
Consumer retains local leaf.color, cloud modulation, exact-zero guard,
night/city tail and final Beer transport in their original order.

Worker's proposed slot: f32 after leaf status, byte148 in existing padding before
color160; preserve leaf176 and dry/full pixel1104/3024 strides. This MUST be
checked by generated ABI/layout tests before implementation acceptance, not
treated as a new finalized contract from this audit alone. Keep group2
storage0/uniform1 and Z3 dry/Z12 water, tile-major ordering, no aliasing or
undefined cross-frame/padding reads. Initialize scalar for EVERY leaf status,
including MISS/unshaded/emission/water; preserve eligibility and
mainShadows=select(u.flags1.z,1,fullShade>0.5). Apply before reachability pruning.

Coordination sites: ray-pass-manifest.js stage/export descriptors,
rhi/webgpu-pro-pipelines.js readiness, rhi/webgpu-glass-transport.js dispatch,
native staged exporter/descriptor tables and native/src frame profiler slots.
Native pro_frame/pro_transport already execute generated staged graphs; keep
one common shader math source, not native/browser hand-copied shading.

## Gates And Limits

Need actual generated closure separation, ABI/Naga checks, poisoned-scratch and
omitted-producer GPU controls, old/new HDR equality across every leaf status,
matched driver compilation A/B, whole-frame overhead and ordinary images.
This cut does not remove nested sky/optical-depth cost. No predicted seconds,
FPS improvement, native parity or deployment claim. Do not start this work in
the middle of the live aerial-field space comparison.
