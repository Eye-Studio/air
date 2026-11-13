# Managed history in full RHI

Owned D3D12 child27516 completed exit0 after175.981s, no GPU errors or fallback
texture diagnostics. Actual RHI, real canonical primary trace, authored planet
geometry/materials/atmosphere and post/output ran at512x320, display1024x640.
Tracked content and managed submission were enabled.14history frames progressed
through12phases then2reuses; completion status returned idle without failure.
Candidate and subsequent canonical display RGBA are byte-identical.

This deliberately excludes raster Rocket and custom primary meshes. The fixture
is a distant authored camera (house/balls small), NOT the observed near-pad view,
ordinary browser or an actor test. Clock and stochastic tick are frozen. The
input-settings receipt retains authored rasterRigidPending=true, while the
executed driver explicitly sets effective frame.rasterRigidPending=false and
includeRigid=false for this mode. The old generic sceneIdentity receipt wording
is superseded by this explicit scope; subsequent driver receipts state exclusion.

Measured GPU frame times include all frame passes. Two reuse samples were
7.143424/6.619136ms; one subsequent canonical was9.043968ms. These are insufficient
for performance acceptance, not balanced cohorts or a claim about game FPS.
Only displayed pixels compared; no stored HDR comparison or content mutation
was performed. Startup remains long and unresolved.

Reproduce (fresh output directory; serial GPU ownership):

```powershell
$env:AIR_ATMOSPHERE_SOLAR_HISTORY_RHI='1'
$env:AIR_SOLAR_HISTORY_MANAGED_RHI='1'
node tools/rocket-rhi-frame-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/solar-managed-full-rhi-20261114 . https://airengine.tech/
```

Archive: evidence/solar-managed-full-rhi-20261114/gpu.zip. Contains terminal owner,
source provenance/executed driver, reports and image pairs. Large relief payload
remains in local output, not duplicated in the archive. Next: actual geometry
mutation/reset with stored HDR, primary ownership/texture admission and balanced
complete frame costs, then ordinary host. No production/native/default activation.
