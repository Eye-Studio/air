# Native Terrain And Water Packet Ownership

## Implementation

`native/tools/export-surface-contract.mjs` evaluates the actual JS terrain/water
packet APIs in DOM-free VMs and emits Rust numeric ABI constants. Cargo build.rs
tracks both authored packet files and exports to OUT_DIR/surface-contract.rs.
Required constants fail closed on absence/noninteger/invalid values. No copied
Rust header offset table; compile assertions preserve contiguous XYZ assumptions.

`native/src/gfx/surface_packets.rs` is an internal child of scene_buffers, so
standalone probes can use it without importing the game renderer. It admits
v1 terrain patches, contiguous v2 collections, disabled headers, and the current
water header. Checks include finite data, exact lengths/used size, capacity,
directory bounds/no overlap, integral cell counts, spacing/lattice spans, height
bounds, right-handed orthonormal frames, positive water radius/IOR and optical/
weather/wind/iteration ranges. Internal zero disabled headers remain compatible.

`SceneBuffers::upload_terrain` grows owned storage only after complete admission
and device-limit checks; smaller packets reuse capacity. Header declarations,
not allocation length, define live grid data. Rejected input keeps prior buffer
and metadata. upload_water now uses the same shared-layout admission and retains
the water-free owner guard. Ordinary game scenes still leave surfaces disabled.

`encode_surface_rebase` receives a host-computed f64 anchor-minus-eye shift and
uses immutable local base origins. It validates ALL new positions before recording
copies. One small encoder-owned staging buffer updates only12bytes per terrain
patch plus12bytes for water (at most204bytes/view), never the full height payload.
No cumulative rebasing, reconstructed global f32 coordinates, CPU GPU-wait or
redundant rendering. Queued initial packet upload must precede capture_view;
recapture bindings after storage growth. Retain the source f64 anchor in the
scene/world owner, not the rounded uploaded origin.

Command-encoder copies, rather than queue writes, preserve distinct eye/view
origins inside ONE submit. This is a resource contract for later stereo/VR
integration, not a headset/runtime acceptance claim. Terrain-enabled buffers
require world_geometry specialization even when the scene has no gravity body;
Lab must not silently run a shader with that feature removed.

## Executed Evidence

- Node contract4PASS; final binding/contract8PASS. Exact constants match real APIs,
  deterministic CLI/import safety, malformed required constants leave output intact.
- Native CPU tests parse real JS-produced v1/v2 basin and water packets with a
  body translated to1e12m and rotated geographic frame. Additional malformed
  directory/length/cells/frame and immutable rebase tests pass.
- Final native regular77PASS17ignored4.84s. All-target CheckOnlyPASS2.06s.
- Actual RTX3060Ti GPU fixture passes DX12/DXC.41s and Vulkan.27s:
  disabled initialization; validated upload; growth; shrink with different old
  tail heights; v2 two patches; immutable shifts; rejected NaN/invalid data leaves
  previous GPU values; water-free rejection; disable. Two view-specific rebases
  plus dispatch/readback snapshots in ONE command buffer/submit produce distinct
  exact terrain/water positions, not the last eye's position in both outputs.
  Repro: AIR_GPU_BACKEND=dx12|vulkan cargo test --offline --manifest-path
  native/Cargo.toml --bin gl-native --features native-jolt native_surface_packets_gpu
  -- --ignored --nocapture. DX12 uses AIR_DXC_DIRECTORY with SDK x64 DLLs.
- Full Node suite1473total/1458PASS/15skip/0fail14.76s, native-surface-node-suite.log.
  Old header source-pinning test required literal32 and no terrain upload; updated
  it to verify generated sizes, initial disabled storage, admission-before-write,
  retained owner guard and encoded per-view copies, not delete its assertions.

Local logs in `.air-agents/`: native-surface-{contract-node,binding-tests,
final-tests,all-targets,encoded-dx12,encoded-vulkan,node-suite}.log. GPU fixture
reads actual uploaded storage using compute; it does NOT execute water optical
transport or prove visible waves, bottom collisions, shoreline quality or FPS.

Codex Kuhn implemented the two-file exporter/Node-test subtask, completed with
4focused tests, no GPU/build/app launches. Coordinator reviewed, added scoped temp
cleanup/hidden child flags, implemented storage/admission/view contracts and ran
integration/GPU checks. No retry; worker duration/token usage not reported.

## Remaining Lake Delivery

No Lake scene/menu entry or ordinary rendering consumer is connected yet.
Next export/consume shared Lake factory/basin packets and poses, choose WorldWater
profile, upload before view capture, encode rebase per view, then connect actual
Jolt bottom mesh and suppress the old spherical tangent floor inside basin
coverage. Preserve terrain/water/physics geometry identity; water is not a rigid
floor. Wave controls must feed the common packet/WGSL, not a second implementation.
Full above/below-water optics, storm/shoreline/foam, performance, native menu and
world/rocket/XR parity remain open. No native window restart or browser/server
changes this step; existing native3164 remains in MENU. No web deploy.
