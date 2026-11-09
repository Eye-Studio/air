# Lit Persistent Rocket Smoke And Fuller Grass

## Implementation

`physics_wasm/src/rocket_plume.rs` is the shared Rust effects owner. Production
explicitly enables a90s smoke profile:16births/s,192kernel limit,1.8m initial
radius,0.35m/s expansion and0.88initial center opacity. At capacity the oldest
two kernels coarsen with volume-weighted position/velocity/age/opacity before
new birth; ground projection is restored immediately. Old smoke does not vanish
on engine cutoff. The legacy default remains unchanged for frozen controls.
This is bounded visual cloud evolution, NOT Navier-Stokes/combustion simulation.

`shade_smoke_particles` consumes owned particle/emitter snapshots and the view
origin. Uses HG phase (g=.25), spherical planetary Sun eclipse and bounded
finite-line solid angle for flame illumination. No constant self-emission or
night floor is added. Cutoff removes source light immediately while opacity,
position, radius and lifetime remain. It returns linear HDR radiance, not RGB
albedo; flame radiance remains unchanged. The camera-relative conversion is
F64 before GPU packing. Browser calls the same Rust code through WASM; native
calls it directly. `rocket_plume_api.rs` owns the strict packed bridge.

`rocket-plume-kernel.mjs` snapshots/adapts this state. `rocket-rigid-layer.mjs`
uses the captured particles and sources for all eyes, not a later simulation
state. Production `rocket-world.mjs` explicitly selects persistent smoke.
`rocket-plume.mjs` litSmoke option integrates Beer coverage through a sphere
chord;192kernels, unchanged48B instances/96B camera, no pixel light loops,
new bindings, textures or full-screen pass. Legacy default shader is retained.
`rocket-plume-pass.mjs` explicitly admits prelit HDR smoke for this option.

Native `rocket_lights.rs` appends shared nozzle emitters transactionally to the
existing lamp packet before upload/uniform capture. F64 body-relative eye is
subtracted before F32 packing. Rejects poison/capacity overflow without partial
mutation. Rocket selects a new world-dry-lit source profile at scene admission,
even before ignition: world+lines, no water/orbital/relief capability. Other
scenes keep their source profiles. Shared WGSL remains the lighting source.

Dense grass keeps36tufts/m2/32768instances/65536triangles but increases actual
blade half-width3..6cm ->4.5..9cm and height18..50cm ->22..65cm. Conservative
tile bounds expand accordingly. Standard profile bytes, RNG, world-fixed tile
coordinates, rank LOD, cache and build budgets remain unchanged. No new shader.

## Evidence

Actual shared-WASM tests: cutoff-night RGB0 with unchanged opacity>.5; source-lit
smoke warm; daylight still lit after cutoff; bounded192kernels during60s burn,
smoke still present40s after cutoff and expired by90.25s. Legacy JS/WASM particle
reference tests pass unchanged. WASM ABI verifier50assertionsPASS.

Actual production plume pass on D3D12,128x128: night-burning center RGB
(.281738,.104309,.022995), night-cutoff(.013939,.013939,.013939) over grey .08
background, day-cutoff(.080750,.082947,.084717). Dark cutoff still attenuates
background. Shader/pipeline15.23ms on final probe; no GPU errors. PNGs inspected.
This is an isolated plume draw, NOT ordinary game/FPS or volumetric shadows.

Actual1280x720 full forest/cascade/fog fixture rerun with new dimensions, images
inspected. Near instances31896 ->31900 from larger conservative visibility
bounds (both within32768);269194pixels nearer by>5mm and ONE farther raster
interpolation outlier, retained rather than hidden. All fixture errors0.
No new source variant or triangle cap. Not whole game/character/native grass FPS.

Native Cargo --lib rocket:10PASS/2GPU-ignored, all generated WGSL validated.
Profile source tests9PASS. Initial build validation assumed five profiles and
all nonforest profiles orbital; updated explicit catalog to six and the new
false orbital capability. Historical188-file hashes unchanged via exact old
plume factory reconstruction, with current lit factory independently asserted.

Retained compact GPU archive (not every full forest frame):
docs/evidence/rocket-smoke-fuller-grass-20261110/gpu.zip,23728995bytes,
SHA256032ff924bfefa320d75d8c2f8c206cca7e6f21fa8acbd38aeed7dc715a5e100f.
Tests authenticate it and reconstruct actual smoke HDR centers and grass depth
coverage. Build/full-suite/delivery follow-up belongs in this document.

## Delivery And Provenance

Web runtime e11d2d3a4b9cf5e3106529188c41938cde593d14 is published by successful
deployment42720204103. Independent public HTTPS and trusted localhost4173
verification passed against that exact revision. Selected build passed240.2s;
selected Node suite3443PASS/41skip/0fail. Public/local receipts are retained in
docs/evidence/rocket-smoke-fuller-grass-20261110/.

Native host/emitter/profile changes described above belong to coordinator
commit456302d29, NOT the selected public release. Shared Rust/WASM and browser
smoke/grass are in that release; this does not establish native feature parity.

## Remaining Limits

No inter-kernel light extinction, smoke casting geometry shadows, multiple
scattering, volumetric refraction or full fluid solver. Planet eclipse is not
general scene visibility for smoke illumination. Native window/full scene not
visually accepted. Browser Use unavailable; Computer Use stopped by URL policy
and was not retried or bypassed. Whole-game FPS and cold Rocket compilation
remain OPEN; the separate D3D12 DirectLighting probes exceeded60s. No claim the
smoke/grass publication fixes that driver-compilation problem.
