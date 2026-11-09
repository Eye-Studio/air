# Dry Forest And Local Single Scattering

## Current Implementation

Shared `engine/game/forest-scene.mjs`: 1088 seeded bare trunks,30-46m tall,
6m nominal spacing, curved/leaning three-section hexagonal tapered geometry.
One merged mesh:52224 triangles/156672 vertices, no conical canopies. Physics
uses3264 static oriented segment bounds, excluded from ray boxes and pruned by
physics interest. Native admission raised to4096; export keeps actual shared
mesh/colliders. No separate native tree generator or new external assets.

Core visibility is40m at1% transmission instead of100m:2.5x extinction, same
smooth ellipsoidal boundary and analytic optical-depth integration.

`shaders/webgpu/local-fog-lighting.mjs` adds bounded solar single scattering:
HG g=.65, engine solar irradiance units, atmospheric-column beam attenuation,
isotropic one-scatter sky boundary estimate,8 midpoint incident-light samples.
View-opacity weights integrate each segment exactly. Incoming sunlight is
attenuated along its path through the same volume, independent of whether the
camera is inside or outside. No constant emissive color is added by ordinary
browser/native hosts. This is NOT a complete atmosphere LUT or multiple
scattering solution; atmospheric boundary illumination remains approximate.

Browser/native keep the same128B packet: camera/Sun dots11/15/19, altitude27,
volume-projected Sun28-30, intensity31. Camera projection remains F64-relative.
The one shared WGSL module is generated and Naga-checked for native too.

## Verification

GPU8-case scalar fixture passed D3D12 with exterior/inside and no-Sun/night/
miss/zero-density/short-clear controls, poisoned outputs and CPU double oracle.
Compilation43.781ms in this isolated run, NOT browser/fullscene startup.
Eight-midpoint error against256 samples reached0.005384 absolute in the selected
fixture; source integration is approximate, not unbiased/exact transport.
Immutable small receipt: docs/evidence/local-fog-solar-20261109, independently
checked by tests/local-fog-solar-evidence.test.mjs.

Actual new forest mesh + shared fog512x320 isolated raster fixture passed:
65210 tree pixels,83858 ground pixels,14772 sky pixels,160 CPU witnesses,
max F16-compose error0.00006034, unchanged depth/material/metadata alpha,
zero GPU errors and disposed resources. Local captures:
.air-agents/forest-dry-solar-qualified-20261109. Image inspected: tall bare trunks,
dense blue-gray fog; technical low-poly result, not photorealistic quality.
Synthetic ground/sky, no ordinary browser/native image/FPS claim.

Jolt tests compare both unchanged and matched out/back rebase histories at the
unchanged10-micrometre translation tolerance. Previous asymmetric comparison
also changed solver rebuild history and differed0.171mm even at the origin.
No tolerance was relaxed; both matched-history pairs now pass. Geometry bounds
tests cover117504 end-ring corners with1.32micrometre max F32 reconstruction
overshoot. This does not prove exact Jolt convex-rounding mesh containment.

Historical captures are not repinned: tests reconstruct the original constant
fog WGSL and pinned original forest factory; old raw sources/images remain
immutable. These checks are not requalification of new rendering.

## Open Work

Local integration qualification: fullNode5989tests/5951pass/38skip/zero failures,
130.308s, plus the subsequently added immutable solar receipt test1pass. AllPro
passes assemble. Offline gl-native check16.14s passed, generated WGSL Naga-valid;
native forest/solar-packet units9pass after correcting one stale old triangle
count. No Cargo generation overlapped the full Node suite. Web build168.5s:
app.231469624d.js / character.b2ffaa6764.js / styles.be87a848e6.css, dirty02e4629d2
source (before the PNG/forest commits). Trusted local ground HTML references
both new bundles. This is local research-tree output, not the public runtime.

Real geometry-based tree shadows on ground, character and other trees, with
their visibility also used for sunlight in fog, are REQUIRED and NOT implemented
by this milestone. Do not use proxy/blob/decal shadows or multiply total HDR
lighting to fake direct-light occlusion. Grass and small terrain undulations
are a subsequent task; render and Jolt must share the same authored triangles.
No ordinary gameplay/FPS, final realism or production acceptance yet. The full
original platform/performance/water/geography/optics goal remains active.
