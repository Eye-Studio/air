# Indexed Terrain: Actual Vulkan Depth And Seam Gate

Successor to boundary-locked CPU meshes. Actual offscreen NVIDIA rasterization
now verifies an indexed mixed-LOD seam and geometric depth. This is NOT active
game terrain, whole-planet coverage, browser/Metal parity, lighting/normal/VR
acceptance or an FPS improvement. No runtime/default/deployment change.

## Shared Contracts

- `rhi/indexed-terrain-mesh.mjs` packs source-identified Float64 vertices onto a
  common regional integer lattice, subtracts world doubles before f32 conversion,
  checks basis/handedness/ranges, and owns copied positions/indices. Neighbor
  equality requires identical lattice, common frame/origins and height samples.
  Producer errors remain trusted inputs, not independently certified topology.
  Output error includes producer bound, basis scale, f32 conversion and a world
  construction allowance. No physics or renderer publication occurs.
- `shaders/webgpu/terrain-indexed-depth.mjs` is the ONE WGSL source for an indexed
  Float32x3 vertex stream,80-byte view/tag uniform, geometric depth and patch
  class/coverage output. Native consumes exact generated text, not a Rust copy.
  It is a depth-validation shader, not finished lit terrain material transport.
- `native/src/bin/indexed-terrain-probe.rs` is a headless wgpu24/Vulkan consumer:
  RGBA32Float +Depth32Float, indexed triangle lists, one clear per variant,
  row-padding-aware word readback, uncaptured/loss/error scopes, bounded polling
  and RAII device destruction. Host pipeline creation/driver calls themselves
  are not cancellable deadlines. CPU admission precedes GPU acquisition, counts/
  file sizes are capped, outputs use create_new. Failure retains empty/partial
  evidence rather than deleting a pathname another writer could replace.

No existing DDA/Jolt regular-grid packet was reinterpreted as fan geometry.

## Actual Workload And Controls

`tools/indexed-terrain-fixture.mjs` uses the central64x64-cell crop of the retained
frame217 height grid (4mspacing), plus an east-mirrored neighbor with identical
shared edge. This is a real source crop, NOT an entire256cell patch/world.
Two adjacent meshes are packed relative to the same6371000m regional origin.
The256x128 orthographic fixture draws four variants on the same device:

1. Both complete full-resolution meshes.
2. Left unchanged, right coarsest boundary-locked LOD (256triangles).
3. Deliberate4m right-patch shift, opening a known two-pixel seam strip.
4. Restored original meshes.

The final projection is dyadic; all projected mesh vertices are exact integer
pixels. An earlier non-dyadic projection executed successfully but FAILED the
strict independent reference-depth oracle: maximum5.939536e-6 exceeded1e-6.
Raster subpixel vertex snapping was not isolated there. No tolerance relaxation
or quality acceptance was made. Both original and aligned raw plans/readbacks
are retained separately; the changed projection isolates this source of error,
not a repeated unchanged warm performance trial.

## Accepted GPU Evidence

Actual adapter: NVIDIA GeForce RTX3060Ti, Vulkan, driver617.42. Small probe build
completed offline in79s; both actual runs exited0, without a window. Final gate:

| Observation | Result |
| --- | ---: |
| Missing mixed-LOD coverage pixels | 0 |
| Deliberate seam holes | 256, exactly the expected strip |
| Maximum difference to independent CPU depth oracles | 8.501720e-8 |
| Oracle allowance (unchanged) | 1e-6 |
| Mixed versus reference depth difference | 0.033942729 |
| Producer/packing position-derived depth allowance | 0.063215702 |
| Unchanged left patch and restored full output | Word-exact |
| Validation/uncaptured/loss errors | None |

Full-grid triangle interpolation and separate fan-triangle barycentrics provide
independent CPU reference/mixed/control depth checks. Gap control must preserve
coverage and class OUTSIDE its expected strip; an entirely blank control fails.
Constant depth shared by all variants fails the reference oracle. Both earlier
false-PASS risks were found by independent review, fixed, and retained as
rehashed readback-mutation tests. Incomplete readback also rejects.

The coarse view is intentionally a seam stress test, not a declaration that its
normal/shading appearance or LOD choice is acceptable in this close viewpoint.
Position-derived depth allowance here must not be generalized to arbitrary
perspective/rotated same-pixel visibility.

Depth visualization `docs/evidence/indexed-terrain-depth-20261105.png`: left
reference, middle mixed, right shifted negative control; missing pixels red.
It maps GPU depth words to grayscale, not a screenshot of the finished game.

## Reproduction And Retention

Generate the fixture with `createIndexedTerrainFixture()`; write ONLY `plan` to
a new absolute JSON path. Build `cargo build --offline --manifest-path
native/Cargo.toml --bin indexed-terrain-probe -j 2`, then run that binary with
absolute plan and NEW-output paths. Analyze using
`analyzeIndexedTerrainFixture(report, fixture)`. Existing-output negative control
exited1 with unchanged original SHA; invalid index exited1 before creating output.
No Defender, quarantine, trust, browser flags or driver settings were changed.

Retained compressed inputs and raw word reports:
`indexed-terrain-{plan-unaligned,unaligned,plan-aligned,aligned}-20261105.json.gz`.
`indexed-terrain-analysis-20261105.json` binds actual plan/report/executable and
four source hashes; `indexed-terrain-sources-20261105.json.gz` preserves exact
source text. Original aligned report4581331bytes SHA:
`6e84aae4a0cbd7727d6bae9d8672a04b1db2399865aa84a2c3f2ea69ffb2a9ea`.
Plan SHA: `d6b9b97dee37c63c6e2c0507847bc17a53758181f7f1e2c1ca1ee7fe9a475de6`.
Node tests reproduce analysis from retained words without GPU or433MBcapture.

Three new Node tests/full suite3556PASS55skip0fail58.461s; native build and
actual Vulkan draws are separate evidence, not replaced by Node source tests.
Independent Codex worker authored the probe and reviewed shared packing/analyzer;
coordinator integrated, fixed review findings and ran every build/GPU/control.
No paid Cursor retry. Worker closed, build/test/probe processes terminal; existing
native game, HTTPS server and browser windows untouched.

Next: bind indexed geometry to authoritative local/global first-hit ownership
and game frame targets, then validate normals/materials, shadow/reflection,
perspective/stereo, backend parity, moving views and whole-frame cost. The raw
global query cannot simply be skipped because a local triangle was rasterized:
any fast path needs proof that no earlier UNMASKED global root precedes it.
The original Earth FPS/NVIDIA startup and full product goals remain open.
