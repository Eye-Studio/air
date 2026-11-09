# Sky indirect browser integration seam

Shared `rhi/webgpu-sky-indirect.mjs` owns optional bake/consumer preparation,
latched failure, bounded tickets, same-encoder dispatch, submit fences and
explicit discarded-encoder cleanup. It neither starts compilation on encode
nor allocates GPU resources before a demanded, admitted real dispatch.

`rhi/webgpu-pro-pipelines.js` exposes explicit preparation with a trusted
qualification. Both stages use the existing serialized compiler and shared
pipeline cache. Unsupported world/relief/cloud capabilities reject preparation.
The active source/cloud bank must still be eligible at dispatch time. No
canonical pass or existing shader source is replaced.

`rhi/webgpu-frame-targets.js` attempts this path only for an actual indirect
pass with explicit input. Rejection runs canonical indirect exactly once.
Owned encoder, scene/buffer groups and viewport dispatch cannot be overridden
by input properties. `rhi/webgpu.js` exposes preparation/status, passes input
only after checking its F64 render origin and F32 Sun/body/atmosphere values
against the actual uploaded view, and retires/discards through the existing
submission, abort and renderer-disposal lifecycle.

## Actual Evidence

Owned D3D12 child8544 exited0 in12.107s. Exact raw controller output equals the
previous qualified actual-house image byte-for-byte. A rejected Sun-disabled
input allocated no resources. One slot allocated/retired; zero errors/tickets.
Sources, packets, WGSL and image are retained in
`docs/evidence/sky-indirect-integration-20261109/` and authenticated by tests.
This GPU run exercises the new controller with actual scene bindings, not the
ordinary browser application or the Rust graph.

Node tests execute the actual production target-dispatch method and verify
single-path selection, stale-frame rejection, immutable encoder ownership,
failure latching, capacity fallback and fence/abort/disposal. Existing extracted
RHI fixtures now include their new optional pipeline dependency. Historical
tick-source authentication uses an exact whole-file sky-hook reversal, with
hashes before/after and drift rejection; old evidence is not requalified.

Independent review found input encoder overriding and stale Sun coherence;
both were fixed before this checkpoint. The earlier full Node attempt failed
on newly missing extraction-fixture dependencies and historical source pins;
those failures were not accepted or hidden by weakening runtime assertions.
The corrected complete suite passed5530tests/38skipped/0fail in118.031s;
subsequent focused28tests include the new archive and central-cache coverage.
Both integrated WGSL modules pass Naga; no Cargo generation overlapped tests.
Root production bundle build succeeded129.0s (dirty a2425bc3f snapshot,
app.c7af71981b.js/character.8e87fd5242.js); final compiler-stop dispatch guard
has17focused tests passing. A local build is not a public deployment receipt.

## Open Gates

There is deliberately no default scene activation: current qualification is a
sampled cloud-free spherical domain near one actual-house altitude, not a global
terrain/cloud model. No current game scene authors `skyIndirectInput` yet.
The full objective still requires relief/cloud-aware qualification or a general
atmosphere model, scene-authored demand, full moving-frame measurements,
native graph/group2 integration and browser/native image acceptance.
The native review identified insertion in `ProFrameGraph::encode_scene_fog_profiled`
before indirect `pass.encode`, an optional G2 `ProImagePass`, shared JS shader
exports and F64 descriptor staging in `Renderer::render`; no Rust implementation
or parity is claimed here. Public remains38d29799d; no tool-only deployment.
