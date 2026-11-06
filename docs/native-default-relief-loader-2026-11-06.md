# Native Default Global Relief Cook

`native/tools/export-default-relief.mjs` validates the permanent ETOPO base
metadata, source length and SHA-256, then calls the existing shared transfer
producer. The body radius comes from `EngineBodies.createDefaultWorld`, not a
second native constant. Cargo watches all producer, authoring and source inputs
and writes the derived manifest/binary only to OUT_DIR. Source assets remain
unchanged. The cooked payload adds 9,331,264 bytes to the native binary before
linker/package compression; it is the coarse global parent, not detailed tiles.

`native/src/world/default_relief.rs` embeds those artifacts and admits them
through `GlobalReliefPacket::decode` once. A OnceLock retains an immutable Arc;
caller radius validation cannot poison admission with an incorrect first call.
There is no runtime Node, filesystem access, network request or new sampler.

## Verification

2026-11-06 on Windows:

- `node --test tests/default-global-relief-export.test.mjs`: 2 passed.
- Native offline `--features native-jolt --lib world::default_relief`: 3 passed;
  rebuild 42.91s, tests 0.13s. The build also validates generated WGSL via Naga,
  not GPU pipeline execution.
- Real dimensions 2160x1080; 2,332,816 words including the shared 16-word header.
- Source SHA-256
  `28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b`.

## Open Gates

This loader is not called by ordinary scenes yet. Profile capability,
conditional binding18, all primary/secondary transport consumers, actual scene
images and cost checks remain required. Start with Orbit; Earth needs an atomic
terrain/collider/props/render transaction before activation. Regional detail,
photographic streaming, Metal/device checks and whole-frame FPS remain open.
This native-only cook does not constitute a new web deployment.
