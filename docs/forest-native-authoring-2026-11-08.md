# Shared Forest Native Admission

## Implementation

`native/tools/export-forest-scene.mjs` invokes the actual shared
`engine/game/forest-scene.mjs` factory with actual `EnginePlayer` dimensions.
It does not reproduce the tree generator in Rust. Cargo exports a strict JSON
scene packet and a little-endian mesh binary into OUT_DIR. The mesh uses the
existing `packRigidVertices` 32-byte vertex contract; its complete header,
vertices and indices are covered by SHA-256. Palette and ground colors come
from the tracked SVG assets, not native approximations of their colors.

`native/src/scene/forest_authoring.rs` admits the packet with finite F64
anchor-relative coordinates, right-handed orthonormal frames, checked binary
lengths and indices, measured bounds, unit normals, opaque palette, and bounded
allocation sizes. All 624 trunk colliders are retained separately from the
legacy 32-box ray packet. Do not route this list through MAX_BOXES or expose a
native scene whose trees have silently missing collisions.

Independent review identified positive dimensions that underflow at F32 upload.
Player radius, collider half-extents and fog radii now must remain positive
normal F32 values with finite reciprocals. Regression cases include 1e-300,
1e-45 and 1e-39, plus zero/negative values. Current exported dimensions are
unchanged. The packet limits remain 2 MiB JSON and 16 MiB mesh.

`native/tools/assemble-shaders.mjs` emits the exact shared local-fog compose
factory. `native/build.rs` validates it through Naga, including FogFrame=128B,
the 8x8x1 entry point and four expected bindings. This is source/ABI admission,
NOT native GPU dispatch or render integration.

## Verification And Limits

- `node --test tests/forest-native-export.test.mjs tests/forest-scene.test.mjs tests/forest-runtime.test.mjs`: 11 pass, no skips.
- `cargo test --offline --manifest-path native/Cargo.toml --lib scene::forest_authoring::tests -- --test-threads=1`: 4 pass, 212 filtered; final run 9.37s build plus .31s tests.
- `node native/tools/validate-pro-passes.mjs`: pass; assembly/name checks only.
- `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`: pass; no window or GPU dispatch implied.

Full Node run: 5,328 pass, 38 skip, one historical source-pin failure in
`tests/native-dof-auxiliary-receipt.test.mjs` (114.5s). That receipt predates
the new forest export and standalone fog assembly. Its retained files/hashes
are unchanged. The test now strips only the exact two added assembly lines,
two independently hash-pinned build blocks and the one fog validation call;
the reconstructed old sources must still equal their original SHA-256 and
retained bytes. All five receipt tests then pass, including equality of the
45 actual retained pipeline inputs to current shared generation. This is not
a new execution of those historical GPU pipelines.

The Rust tests admit the actual generated 46,176-triangle mesh, 138,528 vertices,
624 colliders, .36m player sphere and shared fog. Mutated schema, frames,
bounds, material alpha, physical sizes and corrupted/trailing/truncated binary
are rejected. These are not native physics or visual/FPS measurements.

Next required work: a generic native static-rigid owner rather than the current
rocket/plume coupling, shared frame placement, separate physics membership,
native local-fog composition after metric raster, and actual window/image/
controls/frame-time acceptance. Native forest menu registration remains absent
until its render/physics path exists. Browser interactive/FPS, tree secondary
visibility/shadows and full fog lighting remain open as previously documented.
No browser source behavior changes or production deployment are claimed here.
