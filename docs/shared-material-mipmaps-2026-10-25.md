# Shared Material Mipmaps

## Source And Ownership

`shaders/webgpu/mipmap.js` now owns `createMipmapWGSL`. The browser RHI consumes
that factory; `native/tools/assemble-shaders.mjs` exports the identical source to
`mipmap.wgsl`. Frozen prior-inline byte equality (including initial newline),
script order and actual native export are tested. Browser filtering and lifecycle
code are unchanged; there is no second runtime mip-filter formula.

`native/src/gfx/mipmap.rs` uses that source with the browser's linear/clamp sampler
and one source/destination mip view per level. Full-chain sizes are floor(log2
max(width,height))+1; odd extents and one-dimensional tails are not 2x2 box filters.
FormatRgba8Unorm, D2, one layer/sample, full chain and sampled/render usage are
validated before any encode. Layout/pipeline error scope is checked before ready.

Ordinary `DecodedSceneTextures::upload` allocates full chains only for the three
Lab material slots, then generates them before publication. Planet/character/data
maps remain single-level as before. `needs_lab_mipmaps` checks actual decoded
extents, so placeholder-only batches compile no mip pipeline. `ray_init.rs` owns
the optional generator in the existing serialized warmup; upload/mipmap errors
mark actual progress failed. The retained-time checklist includes materialMipmaps.
The existing native aniso8/trilinear scene sampler can now address real levels.

Removed the unused second `SceneTextures::load` and duplicate file-decode/upload
function, preventing an alternate mip0-only Lab path from resurfacing. The single
decoded loader still selects the same calm-oak source. Color roles/UV flipping
were deliberately not changed here; native character sRGB/flip parity is open.

## Evidence

Windows RTX3060Ti driver617.42, wgpu24:

```powershell
npm test
npm run build
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
cargo check --offline --manifest-path native/Cargo.toml --bins
$env:AIR_GPU_BACKEND='vulkan' # repeat both commands with dx12
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_mipmap_gpu -- --ignored --nocapture
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native native_texture_upload_gpu -- --ignored --nocapture
```

- JS1357:1344pass13skip. Rust24:18pass6explicitly ignored GPU fixtures.
- Actual Vulkan/defaultDX12 mip fixture:656 RGBA channels across8x8/9x5/1x7/
  7x1/1x1, ten nonzero/poison witnesses, exact mip0, eight rejected descriptors
  with validation and uncaptured-error checks. CPU reference bilinearly samples
  the previously quantized level; tolerance1/channel, not a copied GPU shader.
- Actual production upload on both backends:525276 channels, three final-level
  witnesses, exact mip0, Some/None bypass and only Lab slot full-chain allocation.
  Actual shader textureLoad reads production resources without adding COPY_SRC.
- Native actual1280x800 window Lab: floor1254x1254, wall/ceiling1024x1024, each11
  mip levels. Textures1.60s/materialMipmaps39.8ms in this warm run; base scene,
  specular, retained-time scrolling and menu exit work, no upload/compile errors.
  This is not cold-cache compilation timing, a paired quality benchmark or FPS gain.
- Local production Chrome Lab with the extracted factory loads/rendered actor
  and materials, errors[] and menu exit pass. Automated local HUD was~10FPS and
  public capture1FPS; foreground/throttling and GPU pass timing were not measured,
  so performance remains OPEN, not "fast". Native and browser images are not full
  scene parity; native still lacks the ordinary actor/game/menu implementation.

Logs `.air-agents/native-mipmap-{vulkan,dx12}.log`,
`native-texture-mips-{vulkan,dx12}.log`, `native-mipmap-window-stderr.log` and
`shared-mipmap-node-tests.log`. Ordinary native window left in menu after QA.

Cursor shared-source worker141.567s/eight allowed files/exit0; coordinator reviewed
and integrated. Codex Tesla authored mip and production-upload fixtures, coordinator
ran actual GPU checks; worker closed. No paid retries. Initial build while the
second fixture file was not yet written failed missing-module admission; final
complete tree builds/tests pass, not a shader failure.

## Remaining Gates

No claim of TAAU, geometrical AA, full native anisotropy tuning/UI, character
color/normal/UV parity, native lake/planet texture streaming or Metal validation.
Full objective in `platform-parity-goal.md` remains active. Public delivery must
be checked independently after publication; source/build success is not delivery.

## Publication

Source639c0520adf47582170738fd4ceced2329cd0346 pushed main/release branch.
Deploy40203038644 build121198067114/deploy121198313980 SUCCESS. Public HTTPS
revision/HTML/bundle/UI-assets verification passed, app.284979213d.js and unchanged
character.7f4ec82ee4.js. Actual public Chrome Lab loaded/rendered/errors[]/menu exit
passed; original public Rocket flight tab was untouched. QA returned to public
menu. Clean local dist639c0520 is served by existing HTTPS4173 PID15260.
