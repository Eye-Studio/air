# Primary Terrain Authority Experiment

QA-only AIR_TERRAIN_PRIMARY_AUTHORITY=1 requires AIR_TERRAIN_PRIMARY_RHI=1.
withRasterPrimaryTerrain removes exactly the local intersectTerrainPatch call
from primary intersectGravityBodyHit. It retains global relief, footprint
masking and all secondary source. Raster then supplies the same resident mesh
before lighting. Ordinary browser/native defaults are untouched.

Actual RTX3060Ti/D3D12 owner24892 completed0/154526ms, no deadline. Actual
original/transformed Trace WGSL retained.28steady offscreen frames: median
GPU8.192ms,p959.17504ms. Previous duplicate-surface run8.257536ms is NOT a
paired performance comparison; neither proves ordinary browser FPS improvement.

Inspected final image: mottled duplicate-surface artifact is gone. A local-patch
color boundary remains. Full visual/performance acceptance FALSE. Static128 has
isGravityBody=0 whereas original terrain has1, affecting transport policy. Need
explicit planetary material semantics, coverage/edge/near/backface tests and
generation-matched residency before any ordinary activation. Secondary scalar
atmosphere/Sun traversal and its major costs remain; no claim that this removes
global scalar marching.

Independent review requested single-patch/source authentication. Subsequent
host guards require resident v1/single-patch input; transform compares the WHOLE
canonical primary body before changing its one call. The stricter helper
reproduces retained GPU WGSL byte-for-byte in the evidence test. No unchanged
GPU rerun was performed for guards that do not alter generated module bytes.

Archive: docs/evidence/rocket-terrain-authority-20261113/gpu.zip. Includes raw
inputs, original/transformed module, sources, final images, owner/logs/timings
and qualification.json that distinguishes execution from visual acceptance.
