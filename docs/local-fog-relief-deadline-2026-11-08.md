# Local Fog And Relief Deadline

Historical checkpoint: the missing-forest statements below describe the first
implementation step, not current runtime state. Forest registration and native
routing subsequently landed; see `forest-prototype-2026-11-08.md` and
`native-forest-integration-2026-11-08.md`. Browser frame packing precision is
tracked separately in `local-fog-frame-precision-2026-11-09.md`.

## User-Visible State

The requested walkable forest scene is NOT implemented or registered in the
menu yet. Do not call the work below a finished forest or resume optical QA
instead of adding the actual requested scene. The user wants dense trees,
astronaut/free camera, collisions, fog that hides distant trees around100m,
and a smoothly thinning boundary which can be entered/exited.

The local4173 relief-loader deadline fix is built and served. Ordinary browser
reproduction/console verification is unavailable; this does not prove the
reported user's timeout cannot recur for a genuinely stalled overview request.

## Relief Loading

`engine/terrain/planet-relief-stream.mjs` previously left the overview's30s timer
running through fine-relief loading. A29s overview left only1s for the fine
phase, incorrectly yielding `Global relief deadline`. Overview transfer/hash/
decode now own only the overview deadline. Fine relief retains its independent
existing30s timer. No timeout was increased or integrity check bypassed.
Cancellation preserves original reasons during stream/hash/detail phases.

`tests/planet-relief-deadline.test.mjs` exercises the29s overview followed by
successful fine loading, phase-specific timeout, cancellation/read-lock release,
hash cancellation and no publication after abort. Related host-port tests pass.

Trusted HTTPS GET from this Windows host received the actual9,331,232B overview
with200 in.262443s and TLS verification result0. This is evidence against a
certificate failure on THIS host, not proof that another client's trust store
is configured. A deadline error alone is not a TLS diagnosis.

`npm run build` succeeds in155.5s. Existing4173 server serves new HTML naming
`app.c0d4bc9abc.js` and `character.75b42fe62a.js`. Trusted HTTPS character bytes
exactly match disk:1,237,403B,
SHA256 `75b42fe62a3157047eae2fdd5d970ec23804aa8ae870e0d069199dfaf7d8d043`.
Build revision is99f2c189e+local deadline change; this is not a public deployment.

## Smooth Local Medium

`engine/world/local-fog-volume.mjs` defines an additional oriented ellipsoidal
medium, NOT compressed ordinary air and NOT a replacement for planetary
atmosphere. Fog-droplet scattering/lighting must be added to rendering later;
this module currently computes extinction only.

The profile is1 in the core, then `1-u*u*(3-2*u)` across the boundary, where
`u=(squaredNormalizedRadius-coreRadius^2)/(1-coreRadius^2)`, clamped0..1. Both
boundary slopes vanish. Default ellipsoid radii250/40/250m, core radius.7;
core extinction `-ln(.01)/100` inverse metres gives1% transmission after100m
entirely inside the core. Boundary paths are intentionally clearer.

Optical depth is the line integral over the actual ray segment, then
`T=exp(-tau)`. An outside camera looking through the fog still sees attenuation;
leaving the fog does not globally switch off the effect. Extinction optical
depths add to the ordinary atmosphere and other media; do not add alpha overlays.

The host subtracts the F64 centre before coordinate normalization/F32 upload.
Inner/outer ellipsoid intersections split the ray into at most3 intervals.
Four-node Gauss integration is exact in real arithmetic for each interval's
degree-six profile. No per-distance ray march or stochastic samples are needed.
`shaders/webgpu/local-fog-volume.mjs` provides the resource-free shared WGSL
function, with normalized origin/direction and physical distance in metres.

Input validation rejects sparse vectors/nonorthogonal axes and a core radius
that rounds toF32 one. Unit/world rays, profile, reciprocal/additive optical
depth, dense-midpoint reference integration and planetary-centre centimetre
offsets have CPU tests. These are not a blanket GPU large-world precision proof.

## Actual GPU Evidence / Limits

`tools/local-fog-volume-gpu.mjs` ran512 actual D3D12 cases under the existing
serialized6GiB/120s guards, exit0/no GPU errors. Evidence in
`docs/evidence/local-fog-volume-20261108` retains executed WGSL, all normalized
inputs, outputs, world-space case definitions and hashes. Max optical-depth
error1.74465e-6, max transmission error5.75013e-7 against F64 CPU evaluation.
`tests/local-fog-gpu-evidence.test.mjs` independently authenticates artifacts,
recomputes transformed inputs/references and verifies the current WGSL prefix.

Full Node5307pass/38skip/0fail,115.1s, before the added GPU receipt test; final
focused fog+deadline11/11 includes stricter sparse/F32-domain regressions.
No native bank integration/execution or forest image/FPS claim. No fog lighting,
phase-function scattering, volumetric shadows, multiple scattering, tree
geometry/instancing/LOD, scene controls or collision implementation yet.
Next: implement/register the actual forest and connect shared medium data to
the renderer with lighting and the existing astronaut/free camera lifecycle.
