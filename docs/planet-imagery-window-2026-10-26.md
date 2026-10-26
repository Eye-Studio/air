# Planetary Photo Window

This milestone fixes the single-tile border hole and inconsistent albedo color
space. It does NOT complete planetary terrain, city-scale imagery, native photo
streaming or universal FPS acceptance. The complete goal is unchanged.

## Implementation

`engine/world/planet-imagery-window.mjs::imageryWindowAt` creates a pure frozen
2x2 plan for zoom1..7. The camera lies in the middle longitudinal half; polar
rows clamp naturally. Canonical wrapped source keys coexist with contiguous
unwrapped atlas bounds across180degrees. Shared shader longitude unwrapping
selects that same interval, rather than dropping half the dateline window.

`env/browser/planet-imagery.mjs` reads the four512px source images, composes a
1024px sRGB atlas and publishes only a complete current window. A failed window
retains the last complete surface. There is one pending IO/composition job,
eight decoded source images maximum, two attempts per failed window and bounded
bytes/deadlines. Camera changes abort obsolete IO; lifecycle closes source and
composite bitmaps. The composite stays alive until awaited mip upload completes.
The manifest is revalidated (`no-cache`); permanent JPEG cache URLs include their
SHA256 so a release cannot accidentally keep an obsolete pinned image.

`rhi/webgpu-textures.js` owns the actual1024px texture/11 mip levels and validates
atlas kind, dimensions and geographic bounds. Bounds publish after mip work.
Lab gets only a1px placeholder and does not allocate the world atlas. A new
upload temporarily uses the global parent while its mip chain builds; this is
not a persistent multi-level quadtree or zero-flicker double-buffered atlas.

Global day albedo is now uploaded as sRGB in BOTH browser and native. Shared
`sampleGroundTexture` no longer applies the old pow1.04 correction to unorm RGB.
Consequently child/parent blending happens in one linear space instead of
mixing linear child colors with encoded parent colors. Night-light authoring
and lab material transfer are separate existing contracts, not changed here.

## Permanent Data And Limits

Four real NASA Blue Marble source tiles around23N,0E are in
`assets/world/imagery/nasa-blue-marble/7/{127,128}/{47,48}.jpg`, total26647bytes.
Manifest stores SHA, bounds and attribution. This is a COMPLETE SPAWN WINDOW,
not a complete offline planetary photo pack. Source resolution remains500m;
higher zoom or atlas size does not create street-level detail. The global day
image is the parent elsewhere; new windows can use the public provider.

`node tools/download-planet-imagery.mjs --spawn-window` resumes that pack.
`--window=LAT,LON` prepares another bounded four-tile window, checkpointing each
successful source. One Alps attempt timed out with ZERO new images; it was not
repeated. Do not turn provider unavailability into an endless retry loop.

## Runtime Evidence

- Actual GPU test `tests/planet-imagery-gpu.html`: host loads all four permanent
  NASA sources with external-network fallback FORBIDDEN, builds the real RHI
  texture/mips and runs the actual shared planetary sample function. Eight
  source/quadrant/seam pixel checks PASS (max linear-color error0.001695).
- A separately labelled synthetic four-color dateline fixture runs that SAME
  shader/upload path; eight checks PASS (max error0.001851). This is coordinate
  evidence, not a claim to have downloaded NASA dateline photographs.
- Actual GPU disable/reverse control returns the expected linear-sRGB global
  parent at every sample; errors[]. Evidence under
  `docs/evidence/planet-imagery-window-2026-10-26/`.
- Ordinary Earth, existing QA tab1570324445, actual complete window4/4 and
  ETOPO opt-in active: inspected30km north-up view. Default solar direction
  put the surface on the night side (black image, not a terrain appearance
  acceptance); explicit QA daylight shows the low-contrast Sahara photo on the
  planet, not a floating plane. This does NOT prove high-detail terrain/FPS.
- `env/browser/geographic-view.mjs` offers reproducible FREE CAMERA placement:
  `?scene=earth&globalRelief=1&geoLat=23&geoLon=0&geoHeight=30000&geoSun=1`.
  Heights are above the spherical radial datum, not clearance above terrain.
  It never teleports the actor or claims remote Jolt support. `geoSun=1` alone
  authors overhead QA sunlight; absent that flag, lighting remains unchanged.
- Codex Faraday01a17908 implemented only the pure window plan/tests,7PASS;
  coordinator reviewed, integrated host/RHI, tests and GPU acceptance. Closed,
  no paid worker or automatic retry. Final checks recorded in the short handoff.
- Full Node1540PASS15skip1555total; native134PASS24ignored; native all-target
  check/Naga and browser build pass. Passing CPU/Naga checks are not native
  photo rendering acceptance. No foreground FPS claim from background1fps.

## Publication

Runtime56b0d62d38d952f33e9f225b8f934c7bbc71c26d reached main and deployed:
Actions40366353389 success, build121725010493 and deploy121728757590 on
fsaint-vps-2, builtAt2026-10-26T17:18:11.177Z. Public HTTPS revision/bundle references/contents/UI assets pass the
release verifier. The public geography manifest matches the Git revision;
all four JPEG checksums and9331232-byte ETOPO checksum match the pinned source.
This is delivery acceptance, not public GPU/FPS acceptance: the existing public
tab timed out twice at CDP focus emulation. No browser reset, security bypass,
second deployment or Telegram test was attempted. Local GPU evidence remains
separately scoped above. Global relief stays opt-in; the full goal is ACTIVE.

## Remaining Planetary Work

The local terrain lattice is explicitly limited to4km and retains every
authored physical occupant. It is not a global cell/reanchoring/interest system.
Need globally keyed detailed elevation residency, joint render/collision
transitions, scene/physics interest culling, native imagery/global-relief
consumers, foreground performance and higher-detail open imagery. Global
overview ray geometry remains opt-in; do not enable it by default from the
photo-window acceptance. Never claim the full planetary request complete.
