# Native Rigid And Plume Ownership

## Change

`native/src/gfx/native_rigid.rs` now exposes `NativeRigid::from_rgba` for an
already admitted mesh and explicit RGBA pixels. It has no asset-discovery or
plume-compilation requirement. The existing rocket loader resolves/decodes its
own files, preserves flip-Y, and delegates to this upload path. Dimensions,
checked byte counts, texture limits and finite pivot are validated before
constructing GPU resources.

Sampling is explicit: `MipmappedRepeat` preserves the rocket's sRGB texture,
full mip chain, linear filters, repeat addressing and anisotropy 8.
`PaletteNearest` has one mip, nearest filters, clamped addressing and anisotropy
1; it does not compile or dispatch the mipmap generator. This prevents a future
forest palette upload from blending neighboring material swatches.

`native/src/gfx/ray_init.rs` owns plume creation separately, only for
`SceneActors::Rocket`. `RayWarmupResult` transfers rigid and plume resources
together on successful publication. `renderer.rs` clears both on scene
replacement and requires the plume owner, rocket pose and prepared rigid frame
before preparing particles. Composition borrows that same owner. Unpublished
or failed warmup results drop normally. Rocket transform/pivot/eclipse logic,
HDR composition order and post-submit history commit are unchanged.

## Evidence And Open Work

Two Rust upload-policy tests pass: malformed dimensions/byte counts/pivots
reject, palette filtering is nearest/clamped, and rocket filters/addressing/
anisotropy retain their previous settings. Final focused run: 15.19s build,
2 pass, 216 filtered. `cargo check --offline --manifest-path
native/Cargo.toml --bin gl-native` passes. Independent read-only review found
no concrete regression in this scoped diff; it did not execute GPU work.

Full Node run: 5,328 pass, 38 skipped, one historical renderer source-pin
failure (114.76s). `tests/native-dof-post-policy.test.mjs` now reverses only
the seven exact plume-ownership host edits before checking the unchanged
original source hash and retained bytes. Optical GPU artifacts are not
rewritten. The final focused export/auxiliary/post-policy run passes all 15
tests, including current shader/input equality and the retained image witnesses.
This does not re-execute the historical GPU captures or qualify this upload.

These are CPU/compilation checks, not actual GPU upload/image/FPS acceptance.
No native forest scene is exposed by this change. Static forest frame
preparation, full collider membership in the native player/Jolt route, native
fog owner/composition, menu entry and window validation remain required.
The existing rocket-specific frame helper remains as a compatibility wrapper;
do not feed a fabricated RocketFrame to represent a forest.

No WGSL source or browser behavior changed. No production deployment claimed.
