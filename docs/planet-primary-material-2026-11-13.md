# Explicit Planet Primary Material

The local boundary was not a texture-provider issue alone: canonical scalar
planet hits use albedo*0.68,roughness0.82,reflectivity0 and isGravityBody1.
Generic static128 primary mesh did not preserve these semantics.

createRigidPrimaryWGSL({planetMaterial:true}) is now an explicit variant: albedo
scale0.68 and flags129. Default shader source remains byte-identical. Both direct
and legacy late-raster use stay unchanged. The generic CPU/primary Hit decoders
accept exact128 or129; low gravity-body bit is retained and stale hit3 UV is
cleared for both types. Arbitrary mixed flag combinations remain unsupported.

RHI uploadPrimaryMesh accepts planetMaterial:true. Separate prepared owners share
one per-view batch/depth through handle-to-owner routing; only the first draw
clears depth, including mixed static/planet lists. Terrain layer opts in explicitly
with canonical0.82/0/0 material. Both owner preparations drain during scene cleanup.
Independent review found pre-existing ignored fence-rejection handling remains
open; successful GPU cleanup is not proof of safe device-loss retirement.

## Evidence

52focused source/mock/Naga tests pass. Actual static and planet GPU controls cover
nearest order, occlusion, odd viewport, sRGB UVs, material/depth and decoded body
flag. All static raw .bin outputs are byte-identical to the old GPU receipt.
Archive: docs/evidence/planet-primary-material-20261113/gpu.zip.

Full Rocket RHI owner13072 completed0/154642ms on RTX3060Ti/D3D12.28steady frames,
GPU median8.126464ms,p958.912896ms. Inspected final image no longer has the large
local-patch color step. Snapshot archive rocket-planet-material-20261113/gpu.zip
retains exact producer/RHI source, inputs, image, timing and explicit limits.
visualAccepted/performanceAccepted remain FALSE: one authored view is not edge,
horizon/near/backface coverage or ordinary browser3FPS qualification. No default
QA activation, native runtime parity, production deployment or speed gain claimed.
