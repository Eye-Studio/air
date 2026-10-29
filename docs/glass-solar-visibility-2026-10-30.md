# Exact Glass Solar Visibility Split

## Implementation And Admission

Default OFF candidate, not deployed or performance accepted. Implements the
value boundary audited in docs/glass-solar-split-audit-2026-10-30.md; this is not
the existing MISS sky split or the approximate aerial-field candidate.

Shared source: `shaders/webgpu/ray-lighting-stage-builder.js` adds
splitGlassSolarVisibility before reachability pruning. The producer calculates
the original directionalShadow result. The consumer uses that scalar, retaining
cloud modulation, exact-zero solar guard, night/city tail and Beer order.
Sky, geometry visibility and optical-depth math are not approximated in game
source. Direct generated split source hashes remain unchanged.

`ray-glass-transport-builder.js` initializes solarVisibility in leaf padding:
f32@148, color@160, weight@172, leaf stride176, dry/full pixel1104/3024 bytes.
Producer stores only the scalar; no extra scratch allocation or bindings. Both
passes use group2 storage0/uniform1. Existing tile bounds, leg/status guards and
Z3 dry/Z12 full dispatch remain. Old semantic ownership tests now check the
additional twelve formerly-padding words, not a relaxed padding exemption.

`ray-pass-manifest.js` supplies matching files/descriptors for optional
sky -> solarVisibility -> solarLighting ordering. The RHI/pro compiler consumes
the shared descriptor array for readiness, pipeline layouts and dispatch.
Browser flag glassSolarVisibility=1 is admitted only within loopback precision
QA with framePerf. It does not silently enable ordinary gameplay.

Native export uses the SAME source and getter under strict build-time
AIR_GLASS_SOLAR_VISIBILITY_STAGE=1; unset/empty/0 is baseline, other values fail.
native/build.rs watches that environment variable. Native profiling appends
visibility at slot6, preserving slots0..5; seven-value diagnostic log is named
prepare/expand/lighting/sky/solar/compose/solar-visibility. No native hand-copied
lighting function. Private pre-existing native work is excluded from staging.

## Verification

- Full development `npm test` with AIR_WGSL_VALIDATOR set:2588PASS/1skip,
  2589total,58.259s. Initial stale ABI/source-order assertions were corrected;
  final complete run is .air-agents/glass-solar-visibility-full-v3.log.
- Native command: set $env:AIR_GLASS_SOLAR_VISIBILITY_STAGE='1', then cargo test --offline
  --manifest-path native/Cargo.toml --bin gl-native gfx::frame_profile::tests
  -- --nocapture. Four tests pass; native build validates22shared staged and
  84profile WGSL modules. Build51.62s includes dependency compilation and is
  NOT GPU driver shader timing or native runtime acceptance.
- Manifest/host tests exercise actual generated dry/full/optional-sky compiler
  and resource stage order, depths, storage access and strict/default admission.
  Builder tests verify exact guards/tails, scalar-only store, layout drift and
  pruned closure separation. Native exporter tests use isolated temp output,
  not the checked-out generated directory.
- Actual Chrome GPU fixture: five scenarios each for126full and43dry leaves,
  2535HDR components vs baseline (plus reseeded repeat), all bit-identical,
  maxError0, unrelated scratch unchanged, errors[]. Omitting producer/consumer
  or poisoning produced scalar changes expected controls. Captured report,
  screenshot and unfiltered console under
  docs/evidence/glass-solar-visibility-2026-10-30/.

Reproduce numeric fixture: node tools/glass-solar-visibility-fixture.mjs
.air-agents/<fresh>.json, serve it beside tests/glass-solar-visibility-gpu.html
as glass-solar-visibility-fixture.json on the existing trusted HTTPS origin.
The generator refuses overwriting files or output outside .air-agents.

Important numeric scope: real production tiled entries, helpers and ABI, but
deterministic finite stubs for external visibility/sky/cloud/atmosphere and
fixed absorption coefficients for canonical Beer helper. This verifies the
cut/ownership/status behavior, not physical transport, whole production-module
GPU compilation, final images or FPS. No screenshot timing claims.

## Open Gates

Production compilation has since been executed successfully; see
docs/glass-solar-production-2026-10-30.md. Observed148s baseline vs26+85s split,
uncontrolled cache/order; not universal cold-start acceptance. The original
pending statements below are historical next-step context.

Production baseline/producer/consumer driver compilation A/B, full-scene total
GPU overhead, actual browser/native images and default/public promotion remain
OPEN. In particular the nested MISS sky/optical-depth closure remains in solar
lighting unless the separate existing sky option is selected. Do not promise
one-second shader compilation or treat a larger number of stages as a win.
Next: compile the real unmodified production modules on RTX3060Ti and compare
with the canonical baseline, then measure the complete graph before promotion.

Codex specialist Russell implemented the builder/fixture, and independently
reviewed coordinator host/native integration with no actionable finding.
Coordinator ran Naga/full/native/GPU checks; worker closed. No paid Cursor job
was dispatched while its provider breaker remains active. No new terminal
window/server/app/tab was launched; existing Chrome tab returned to menu.
