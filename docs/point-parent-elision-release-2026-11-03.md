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
Final complete suite without the explicit skip filter: 2917 total,2910 PASS,
7 skipped,0 failed,167.672s. Full npm run build PASS115.2s. Logs retained in
the coordinator outputs directory as parent-elision-production-final-tests-
20261103.log and parent-elision-production-build-20261103.log. This is build
and test evidence, not GPU timing.

Ordinary local HTTPS4173 Earth uses app.5c3d18139c.js and
character.22af934ecc.js without a QA wrapper. Actual DOM reports resident
Jolt terrain, atmosphere ready, reflections ready and NASA imagery4/4. Real
Right input changes the view; actual menu retires the scene. Console errors[]
on this load. Capture/DOM are under docs/evidence/point-parent-elision-release-
2026-11-03. The close initial view is overexposed/prop-occluded; this is startup
and movement smoke, NOT acceptance of exposure, camera composition, complete
refraction or visual quality. Background HUD1FPS is not a foreground benchmark.
Local build-info correctly records6c48137c and dirty=true (logs/fixture cleanup);
do not represent that artifact as a clean public release. Public delivery pending.

The release worktree uses existing prepared asset stores: two declared
ETOPO/imagery-pyramid directory links and the existing unchanged physics_wasm
package. Their build preflights remain enabled. No new data download/cook,
dependency version change or source-asset edit was required.

## Release Gates

### Public Delivery

Runtime6c48137c plus verification commit c11360f41d519416c9cea086dc5f01f47dd5b7de
PUSHED. Deploy41656713330 completed SUCCESS: build/push and deploy/public HTTPS
verification steps success. No manual workflow rerun or extra Telegram test.
Independent tools/verify-web-release.mjs against https://airengine.tech/ and
the exact c11360f41 revision PASS: clean manifest, landing/game HTML, five hashed
bundles and four declared UI assets. Public app20cd9105fd, character22af934ecc,
stylesbe87a848e6, landingd91d546fd2/00c6d53919. Public app differs from the local
dirty-build hash; actual public manifest/bytes, not assumed local hash, checked.

Same existing browser tab navigated from retired local menu to public /ground/:
actual scene-selection menu rendered, actual script URLs match the verifier,
console errors[]. Screenshot/DOM retained with local evidence. This is public
delivery/menu acceptance, not public Earth GPU/FPS or native gameplay acceptance.
Actual Docker data-stage cache reuse was not inspected and is not claimed.

Before publishing: complete production test suite, web package and ordinary
Earth startup/movement/menu/errors with no QA source wrapper; verify exact Git
revision/public entrypoints/bundles/UI assets and actual public menu. Keep
research quality/cost separate from ordinary/public claims. Full original
performance, startup, platform-parity and other feature goal remains open.
