# Shared Zero-Source Atmosphere Runtime

## Implementation

The qualified scalar source-demand policy from
`sunless-atmosphere-2026-11-10.md` is now selected by
`ray-pass-manifest.js::createRuntimeRaySourceProvider`, after stellar and RGB
policies. `sunless-atmosphere.mjs::registerSunlessAtmosphere` provides the same
factory wrapper to browser `env/browser/modules.mjs`, native shader export and
test hosts. No independent platform equations, settings switch, bindings,
uniforms, textures, passes or sample locations were added.

Only the atmosphere factory changes. Other factories and cooperative APIs keep
their identity/behavior. Missing registration or function selector fails closed;
double registration/application and changed integral contracts reject. The raw
factories remain available for explicitly historical source reconstruction.

Prepared-query consumers retain the scalar source guard and typed RGB result;
their producers/readiness/storage protocols are unchanged. This does NOT claim
that an eager prepared-query producer now avoids its own zero-source work.
Cooperative atmospheric kernels are deliberately unchanged. The measured gain
applies to the qualified scalar path with zero solar power, not all nighttime
views or daytime scenes.

## Integration Evidence

Averroes independently added12 provider/registration/resolved-query tests; all
pass. They cover camera/point factory equality to the already qualified policy,
other factory and metadata preservation, cooperative API stability, forwarded
arguments and fail-closed construction. Targeted RGB/query tests and complete
dry/wet pass Naga checks pass. These are source/validation gates, not a new GPU
execution or a claim that the original user image was visually verified.

`tools/verify-sunless-runtime-sources.mjs` compared all12 actual selected
ordinary-source outputs (Primary, Atmosphere, five Direct and five Specular)
to the exact enabled-source GPU capsule. All12 are byte-identical. Receipt:
`evidence/sunless-point-enabled-frame-20261110/selected-runtime-sources.json`.
The source compare explicitly uses the selected checkout's helper/manifest,
not the research tree's different scene implementation. No repeat GPU trial.

Historical RGB probes explicitly reconstruct their pre-demand source provider.
Old manifest/host/loader receipts use whole-file-pinned exact inverses, and old
WGSL receipts remove only the reviewed guard before checking unchanged full
output hashes. No old archive or expected image hash was advanced. New source
inverse tests reject unrelated host edits and malformed guard bodies.

The first research full test run had6792tests/6742PASS/38skip/12fail in297.759s.
The failures were historical source authentication; all49 affected focused
checks pass after exact inverses. Final full-suite, native build, selected
build and delivery outcomes are recorded below when actually observed.

## Remaining Acceptance

Whole-game FPS, source-enabled sunrise brightness, the user's original Sun rim,
Metal/native-window quality, day-star visibility and the complete project goal
remain open. The isolated frozen-core zero-source reduction is not a promise of
the same improvement in every game frame. No Chrome tabs/settings were touched.

## Build And Delivery

Final research suite87858:6806tests/6768PASS/38skip/0fail in331.492s.
Selected suite10954:3543tests/3498PASS/45skip/0fail in72.403s. Selected Cargo
check39839 passed in12.80s with58existing warnings. All tests finished before
their checkout's Cargo generation; no generated-output snapshot race.

Selected runtime commit3eefe06a578e70b15e7811a69110550a15d56258 built clean
in117.4s (owned62389 terminal0), app.bc854a2539.js, character.dbd544c90c.js,
styles.be87a848e6.css. All12 generated sources also match the existing GPU
archive AFTER committing, with trackedDirty=false; see the successor
`selected-runtime-committed-sources.json` receipt beside the earlier source
compare. This is still exact source equality, not a new GPU run.

LAN4173 trusted HTTPS verification passed for the exact revision, both pages,
all five bundles and four UI assets. Immutable bundles were published before
HTML and identity last, preserving old assets and the live server. Receipt:
`evidence/sunless-runtime-integration-20261110/local-delivery.json`.
Main was pushed once. Deploy42887288803 completed SUCCESS. Independent trusted
public HTTPS verification passed for the same runtime revision, both pages,
five bundles and four UI assets: app.e960423b97.js, character.dbd544c90c.js,
styles.be87a848e6.css. Receipt:
`evidence/sunless-runtime-integration-20261110/public-delivery.json`.
Do not repeat this successful deployment or Telegram/network tests. Original
user image, ordinary moving-frame FPS, native-window and Metal gates remain open.
