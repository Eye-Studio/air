# Gravity Material Single Source

## Scope And Contract

`shaders/webgpu/ray-scene.js` now exports the existing planet material body
through `createGravityBodyMaterialBodyWGSL()` and a callable
`createGravityBodyMaterialHelperWGSL()`. The canonical ray factory interpolates
the exact original body. The helper is not added to production modules and no
renderer, query, dispatch, binding, quality setting or default changes.

This is preparation for sharing material evaluation with indexed geometry,
not indexed terrain integration or an Earth performance fix. It avoids a second
copy of imagery/fallback/roughness rules when a new geometry producer is added.

Helper callers must supply an admitted positive metric ray distance, normalized
ray in the same render frame, enabled body, actual terrain normal and winning
ownership. It does not validate a miss or decide whether an earlier global root
or another object wins. `makeHit()` supplies default non-water flags; the shared
body sets gravity-body ownership, reflectivity0, roughness0.82, emission0,
zeroUV and sphereId-1. Day imagery uses the radial normal; actual terrain normal
is retained for shading. Existing night-light evaluation is unchanged.

## Reproducible Evidence

`tests/gravity-body-material-sharing.test.mjs` compares against the frozen
pre-edit factory in `docs/evidence/gravity-material-baseline-20261105.js.gz`.
Uncompressed baseline SHA256:
`a2dd8c514f269b0cb7e961384a1f5b21854b7410117b9c9bc16bcbb5c4d70564`.
Canonical complete scene WGSL remains byte-identical, SHA256:
`88198d1dd1fa6146eaa0079805063c36f591d50d78c29460fb44469377828ad6`.
All14 active passes across four scene capability profiles and16 complete
Direct/Glass/Specular/Glossy graphs match original emitted source exactly.
The test includes a material mutation control and actual Naga validation of the
new helper in the original type/resource context when AIR_WGSL_VALIDATOR is set.

Two historical experimental source-transform tests now inspect emitted WGSL
rather than the factory's JavaScript template. Their original source pins and
transforms remain unchanged; this is not a reopened optimization trial.

Completed research gates: assembly check; focused material4PASS including Naga;
full Node3591PASS24skip0fail (216.018s); ordinary npm buildPASS (145.6s).
Separate selective-release checkout: full Node2993PASS8skip0fail (184.664s),
default-feature offline Cargo checkPASS (16.70s), ordinary npm buildPASS (166.4s).
Local build revisions were dirty; they are not published artifact identities.

No changed-shader image/FPS trial is claimed: production WGSL bytes are
unchanged. Native default-feature check does not prove native/Jolt parity.
The new helper's actual GPU dispatch, material equivalence with an indexed
producer, first-hit/bodyDistance ownership, stereo/jitter, perspective depth,
normals and total frame cost remain OPEN. The broader Earth FPS/NVIDIA startup
and complete product goals remain OPEN. No new deployment in this milestone.
