# Shared Exact Point Parent Elision

## Implementation

shaders/webgpu/point-parent-elision.mjs contains the exact measured pure
elideOpaquePointParent transform. point-sample-fusion.mjs applies it after the
existing fused source is finalized. ray-pass-manifest.js supplies the default
and an internal boolean pointParentElision=false reference path. The low-level
fusion function also accepts {parentElision:false}. Invalid option types reject.

Only existing clear/dry/single-v3 fusion banks opt in. Full/overview/pair,
water/cloud and disabled-fusion outputs remain unchanged. No host resource,
layout, geometry source, ray density, history, solver, tolerance or LOD change.
No additional frame pass or readback. Browser, native assembler and test loader
already register this same pure generator, so no separate backend formula.

At actual f32 point weight EXACTLY1 the field skips the unused finite parent.
Fractional/zero weights retain the original parent and mix. Whole-function pins
guard both target fields; stale/duplicate/double-transformed source rejects.
Finite qualified data remains required. This is not a new pure-domain or root
coverage proof, nor a fallback that drops missing terrain.

## Provenance And Checks

[Measured research d5edacd01](https://github.com/Eye-Studio/air/blob/d5edacd01/docs/point-parent-elision-2026-11-03.md):
714 real ETOPO/Copernicus root/field pairs bit-exact with explicit fractional/
zero/one coverage; seven actual world fields exact at70/150FOV; omitted-world
control detected missing production. Fixed A/B/A wholeGPU37.879808/33.357824/
37.879808ms,11.94%lower versus both controls, p95lower. Not foreground100FPS,
all-scene parity or NVIDIA cold-start acceptance.

Production tests retain an independent legacy generator fixture from e7cffe995
and a frozen measured research transform. Final default WGSL equals their
composition byte-for-byte across actual primary/transport/flag profiles.
Reference opt-out equals legacy bytes; layouts and exclusions remain identical.
Purity tests allow only the exact relative pure helper import, verifying no
transitive host/IO dependencies.14 new/registration tests plus existing routing/
manifest gates total32 targeted PASS; Naga validates56 actual final modules.

Shader assembly PASS. Offline gl-native Cargo check PASS29.19s,52 existing
warnings; this validates generated WGSL through Naga, NOT native gameplay.
Full bounded Node suite2916total/2889PASS27skip0fail79.061s initially retained
the established NASA-pack skip. That actual test was then run explicitly and
PASSED against the real prepared manifest/columns/eight JPEG samples.
Final complete suite, full web package, ordinary image/movement and public
delivery are pending; do not infer them from these checks.

The release worktree uses existing prepared asset stores: two declared
ETOPO/imagery-pyramid directory links and the existing unchanged physics_wasm
package. Their build preflights remain enabled. No new data download/cook,
dependency version change or source-asset edit was required.

## Release Gates

Before publishing: complete production test suite, web package and ordinary
Earth startup/movement/menu/errors with no QA source wrapper; verify exact Git
revision/public entrypoints/bundles/UI assets and actual public menu. Keep
research quality/cost separate from ordinary/public claims. Full original
performance, startup, platform-parity and other feature goal remains open.
