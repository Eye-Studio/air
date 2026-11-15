# Real terrain in the seeded primary owner

Status: isolated real terrain/G-buffer validation, not ordinary scene activation,
complete lighting, imagery acceptance, physics, FPS or native runtime parity.

`tools/raster-seed-owner-gpu.mjs` now has explicit `synthetic` (default) and
`terrain` modes. Terrain mode rebuilds the existing view-qualified adaptive
tile from the actual composed-v4 packet, binds that same packet to canonical
queries, and rasterizes the tile through `createRebasedStaticSurface` into the
new seed owner. A separate immutable zero-depth texture prevents read/write
aliasing. The existing rigid primary shader uses planetary material, ray-plane
metric depth, roughness .82, reflectivity0 and emission0. Textures are constant
white controls, not actual imagery; object/character counts are explicitly zero.

The camera/frame is 512x320 with matching FOV and basis. No source/view gate is
waived, and this helper does not register terrain in ordinary game scenes.

## Hardware result

Corrected child17536 exited0 after23633.6636ms entire process (not steady GPU
frame time), no GPU errors. Empty seed run matches all four canonical MRTs
bit-for-bit. Real terrain changes113471 pixels, leaving50369 unchanged in ALL
four MRTs. Normals versus canonical: p95 .420360degrees, max1.477375degrees,
within the prior5/15degree gates. All130 previously qualified geometric sample
hits remain present, maximum raster depth error .000244140625m below2mm.

Maximum depth difference versus scalar canonical is4.2294921875m. This remains
unaccepted, consistent with the previously observed grazing-root discrepancy;
the exact value differs slightly because this run executes full primary entry
rays rather than the dense root-only helper. Do not turn raster placement or
normal success into a first-root/continuous surface certificate.

Initial child8976 used captured nonzero object counts with dummy zero-filled
object buffers, yielding31685 NaN normals even though the old depth-only tool
check passed. Stronger all-component validation caught this fixture error.
The corrected run disables absent objects and checks every primary component;
no production shader was changed to hide it. Initial output remains local and
is not the accepted archive.

## Evidence And Next Gate

Archive `docs/evidence/raster-seed-terrain-20261115.zip`, SHA-256
`8b00d93566c84c003dcccfdcbac26806f795f963354fc3b076f824f9a9d23b15`.
`tests/raster-seed-terrain-evidence.test.mjs` rebuilds actual packet/mesh/frame,
replays every pixel and rejects nonfinite normals, corrupted fallback and
uncovered material mutations. `tools/helpers/raster-seed-terrain-result.mjs`
keeps raw depth discrepancy visible. No final lit screenshot was inspected.

Next: real terrain view/source publication, scene object occlusion and full-RHI
image/cost with lighting/atmosphere. Primary-only validation cannot establish
the original reported Rocket performance regression is fixed.
