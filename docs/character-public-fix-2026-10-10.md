# Character Exterior And Initial CPU Cost Fix

## Method And Invariants

Browser ray-matched +Y projection needs clockwise exterior raster faces;
native -Y projection remains CCW. Change only browser surface/pro descriptors,
not UVs, actor facing, camera controls, or shadow culling. Character self-depth
remains less/write depth32float.

Reuse the raster Float32Array staging allocation, rewriting every vertex on
every draw; do not cache mutable arrays by identity. GPU queue.writeBuffer
copies the supplied bytes during the call. This does not change the existing
GPU vertex-buffer lifetime contract for multiple differently posed draws.

Skin normal length uses sqrt(sum of squares) for finite positive ordinary
normals; hypot handles underflow/overflow/zero. The mesh, animation, texture
atlas, silhouette and anti-aliasing remain unchanged.

## Checks And Limits

Isolated origin/main candidate with these two source files and three tests:
795 tests pass; clean-tree build succeeds using unchanged-source existing
generated physics pkg (not claimed to be a fresh WASM compiler run).
Real idle/run/jump FBX skinning matches legacy within1e-5; extreme and zero
normals, staging resize and changed-in-place poses have dedicated regressions.
Main projected free/planetary above/below tests pass separately.

Existing IAB15 reused for public baseline and loopback4185 candidate. Ordinary
night lake completed actual GPU startup without console errors. Candidate
shows the back of the astronaut from the rear instead of the visor through
the suit. Public120-sample CPU11.60ms/character3.70ms/packet4.90ms/GPU6.68ms;
candidate CPU10.10ms/character2.70ms/packet4.80ms/GPU6.65ms. Internal640x360,
output1280x720; default Ray/Pro, shadows/reflections retained. Separate runs
and changing time/exposure are not strict matched FPS speedup evidence.

MacBook Air M4 performance is not measured here and remains an acceptance
gate. Full posed BVH CPU refit and12.13MB/frame upload remain costly.
Bright front/back and above/below images, all-scenes performance, native
parity and full goal completion are not inferred from these limited checks.
Public deployment identity must be verified after pushing this checkpoint.
