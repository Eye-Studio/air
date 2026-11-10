# RGB Atmosphere Runtime Integration

## Shared Runtime

`EngineRayPassManifest.createRuntimeRaySourceProvider` now composes the current
stellar policy with `EngineAtmosphereTransport.createProvider`. Browser boot
and native shader export explicitly load that SAME classic shader module.
This is the normal source policy, not another UI flag or extra render pass.
Raw source factories remain available only to historical source/evidence code.

The local `AtmosphereTransport` tuple carries scatter and RGB transmission.
Primary sky, finite surfaces, point diffuse paths, path atmosphere and the
cooperative final compositor retain spectral Beer attenuation. The old vec4
standalone cooperative segment storage API remains explicitly unchanged.
No uniform/bind-group/storage-layout, query-pool or final HDR format changed;
no extra atmosphere integral, sampling loop or GPU texture was introduced.
Register pressure and whole-game FPS still require matched measurements.

## Adapters

Root query adapters now preserve the actual result signature and convert typed
identity returns when extracting void/path helpers:
`sky-query-resolved.mjs`, `ray-direct-sky-query-builder.js`,
`indirect-sky-continuation.mjs`. Point continuation takes scatter from the typed
result without changing readiness, roots, origin ownership or48/96byte records.
Existing optional secondary-origin transformations remain compatible in wet
and dry source graphs; they are NOT newly enabled or geometrically qualified.

Kant's bounded Codex task routed late raster through the common runtime provider
and paired its consumer with the actual canonical producer return type.
Late-pixel filtering, underwater exclusion, staged alpha and borrowed resource
lifecycle remain intact. No GPU/Cargo work by that worker; coordinator executed
the GPU and integration gates. Worker closed; Cursor breaker not retried.

The selected release ports only the common source policy and late-raster
integration. It does not import root-only experimental query/relief/optics banks.
Generic numeric GPU runner/compile dependencies are included as offline QA tools,
not loaded game stages. Old archives explicitly reconstruct radiometric-v2;
they do not pass by pretending to execute today's RGB shaders.

## GPU Execution

Root current-policy sky probe child596 terminal0/1.506s qualifies four modes:
scalar/cooperative integrals and actual scalar/resolved sky composition, each
with16independent homogeneous Beer/source cases and an old-alpha negative control.
Initial11508 passed three modes, then exposed duplicate atmosphereDensity in the
new fixture's cooperative sky prefix. The fix includes only the required optical
depth helper, not a second atmosphere core. Assertions/tolerances unchanged.

Selected runtime owned parent20100 terminal0/4.678s reruns these exact selected
factories, with bounded child ownership recorded separately. Selected late-raster
parent10720 terminal0/3.860s executes the real RHI-created pipeline:217late pixels
change under atmosphere,807outside/ordinary pixels preserve poison, staged alpha
is exact and all RGB is finite. Root precursor1728 was also terminal0/1.364s.
These durations are execution/qualification overhead, NOT game FPS benchmarks.

`docs/evidence/atmosphere-rgb-integration-20261110/gpu.zip`:82914bytes,
SHA256 `5df3aebde4248b2e8aa264577b5cc71395de34f8d29e9a39e3de4deba3d34127`.
Independent tests rebuild exact executed shader sources, recalculate spectral
reference values, inspect raw GPU outputs, reject legacy opacity controls and
verify late-raster viewport/mask/alpha. Both tests pass in root and selected code.

## Build And Source Checks

Root full suite16267:6727tests/6689passed/38skipped/0failed,357.482s.
Earlier53010 had7failures, all historical source preconditions plus a mock that
returned non-WGSL objects. Corrected through explicit historical providers/exact
source inverses and a string-valued mock; original archive hashes unchanged.
The188historical native outputs still reconstruct their original whole-file
pins, separately from the current native export equality checks.

Selected suite1798:3539tests/3494passed/45skipped/0failed,79.080s.
Initial selected76414 had one missing owned-process QA dependency; added the
existing helper, not a skipped assertion. Three extra selected skips are Naga
fixture tests whose standalone validator executable was absent in that checkout.
Selected serial native check75062 PASSED in12.60s with58existing warnings;
Cargo validates the active generated WGSL through Naga. It does not execute
native graphics pipelines or qualify Metal. Root adapter tests additionally
validate actual resolved/direct/point/secondary typed modules using Naga.
The two new GPU archive tests were run afterward and pass; no new full-suite
result is implied by those two focused checks.

## Remaining Gates

Original user images, ordinary browser/native-window appearance and matched
full-frame performance remain unverified. This fixes chromatic transport, not
all causes of a white astronaut/smoke or every exposure/optics issue. Surface
sky irradiance, water/terrain/performance and all original goal gates remain.
Publication requires its own clean build and public/LAN HTTPS receipts.

## Delivery

Selected runtimef082bd9aa5bcb70279682dcd3acd5cd376cd35da built clean in113.4s.
Local app.fe815a0887.js / character.55741bdbcd.js / unchanged styles. Main pushed
once; existing LAN4173 passes independent trusted HTTPS revision/page/bundle/UI
verification. Bundles copied before HTML, build-info last; old immutable assets
and browser tabs retained. Receipt: `evidence/atmosphere-rgb-integration-20261110/local-delivery.json`.
Deploy42877683784 build-push and deploy jobs completed SUCCESS. Independent
public trusted HTTPS verification passes the exact runtime revision, both pages,
five bundles and four UI assets: public app.c56b0d7f71.js and the same character/
styles. Receipt: `evidence/atmosphere-rgb-integration-20261110/public-delivery.json`.
Do not repeat this successful deployment, unchanged GPU/full suites or Telegram
checks. Ordinary user image/native window/Metal/whole-frame FPS remain open.
