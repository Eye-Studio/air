# Native Texture CPU Preparation

Follow-up to native-progressive-frame-2026-10-25.md. The observed53.77s texture
stage was reproduced without GPU/window by `native/src/bin/texture-load-probe.rs`.
Ordinary `textures.rs` now logs decode (including file open/read), Triangle resize
and RGBA conversion separately. No format, resolution, filter, source asset or
texture-role behavior was changed. This is not a cooked-asset/cache implementation.

World, cap4096, same Windows host and Rust toolchain:

- Baseline55,142.2ms. Earth16384 decode20,158.8ms, resize20,524.3ms;
  night8192 decode5,049.0ms, resize7,404.9ms.
- Optimized dependency build6,232.2ms (~8.85x CPU-preparation speedup).
  Earth decode359.0ms/resize2,986.2ms; night87.1ms/1,214.8ms.
- Both produce134,217,740RGBA bytes and exactly the same DefaultHasher fingerprint
  `dba2a1f60a02165d` across dimensions and every output byte. Fingerprint is a
  same-toolchain differential check, not a portable asset identity/security hash.

Cause: development builds executed photo decoder/resampler as unoptimized loops.
`native/Cargo.toml` now applies opt-level3 only to image/zune-jpeg/zune-core;
our host stays debuggable. Existing release profile already optimizes dependencies.
This result therefore improves current development startup, not release-runtime FPS.

Reproduce with `RUST_LOG=info cargo run --offline --manifest-path native/Cargo.toml
--bin texture-load-probe -- world` (or `lab`). Logs under
`.air-agents/texture-baseline-timed.log` and `texture-optimized-world.log`.
Reported total excludes the probe's fingerprint pass. No shader/GPU benchmark
or newly restarted ordinary-window startup measurement is claimed here.

Remaining: ~4.2s resize, PNG decode, GPU upload and first-time texture cooking.
Cursor read-only review79.112s/exit0/no edits confirmed existing native mip/color
parity gaps: native mip0-only vs web Lab full mips; native all Rgba8Unorm vs web
character albedo sRGB and flipped UV convention. Do not silently bake these fixes
into a byte cache. Cache keys must include content digest/cap/filter/role/flip,
must not persist fallback placeholders, and require actual color/mip acceptance.
