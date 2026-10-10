# Native Orbital Uniform ABI (2026-10-11)

Native `FrameUniforms` allocation and orbital precision slots aligned to the
shared browser/WGSL contract. No shared shader, browser, scene, physics, or
geometry changes in this milestone.

## Actual Methods

| Path | Method |
| --- | --- |
| `native/src/constants.rs` | `UNIFORM_BUFFER_SIZE = 31 * 16` (496 B) |
| `native/src/gfx/uniforms.rs` | `compute_orbital_precision_frame`, `native_precision_uniforms`, `write_uniforms` slots 100..107/115/119 |
| `native/src/gfx/renderer.rs` | Passes f64 `camera.pos` + planet `body_center`/`body_radius` (lab: zero body, radius 0) before f32 |

Slots 100..106 match browser: normalized equatorial radial XZ, `rho-(R+200000)`,
body Y, positive-modulo-100 arc phase, iterations 24, ribs 3. Native coverage
index 107 = 0. First-frame rayYSign 119 = +1. Absent previous motion keeps
115 = 0; no fake history and no residual from rounded `body_center_at()`.
Non-finite/overflow inputs are rejected and reported; NaNs are not uploaded.

## Verification

```text
node --test tests/native-orbital-uniform.test.mjs
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
```

The Node test parses shared `FrameUniforms` vec4 count against the Rust constant
and, when `rustc` is available, compiles a harness that imports native
`constants`/`math`/`uniforms` and executes `write_uniforms` for Earth-radius
centimetre residuals, translated center `1e12`, negative arc wrap, lab, and
deterministic first-frame tail.

## Open Limits

Native GPU runtime presentation, temporal previous-motion integration, MetalFX,
FPS, and full browser/native visual acceptance remain OPEN. Compilation and the
CPU uniform harness are not platform runtime proof.

Reviewed Cursor62877437 completed221.091s/5allowedfiles/no violations; integrated
selected perf-web-release only. Coordinator corrected arc modulo to the exact
browser expression, including negative angles arbitrarily close to zero.
Executed actual browser writer -> Rust comparison for5cases (origin/translated/
negative arc/nearlyzero arc/nonaxial position); all7orbital slots agree within
1e-6. Added f64/f32 overflow negatives. Host1128total/1125PASS/3GPUskip, focused
4tests PASS, Cargo PASS with all13module Naga gate (separate shader validation doc).
Cargo defaults still do not enable Jolt; do not claim physics or native image parity.
