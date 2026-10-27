# Planetary Regional Photo Composition

## Implementation

This continues `planet-fine-photo-2026-10-28.md`: the photograph is now selected
by the ordinary planetary imagery owner, not by a separate geographic plane.

- `engine/world/detail-imagery-demand.mjs`: optional provider zoom/candidate
  metadata, conservative spherical 512px output posting and full-footprint
  tile admission. Default WorldCover altitude policy/keys/date seam unchanged.
- `env/browser/app.js`: supplies the view's requested metres/pixel to the
  existing planetary imagery owner. No scene-specific Swiss coordinates.
- `env/browser/streamed-detail-imagery.mjs`: coordinate/provider selection,
  shared bounded readiness polling, regional provenance validation, global
  photo parents before regional photos. At most four regional layers, eight
  detail layers total; all sources share the same sixteen-bitmap LRU.
- `env/browser/planet-detail-imagery.mjs`: decoded images carry source/receipt
  metadata. Cache identities include source root, not just ERP tile key.
- `env/browser/planet-imagery.mjs`: one serialized atlas publication owner;
  installed-source status is computed from actual loaded layers, not merely
  the requested provider. Fully nodata regional layers are not advertised.
  Nominal source resolution and atlas north-south posting are distinct.

There is still one 1024-square atlas, one planetary material and the existing
radial terrain field. No additional GPU pass, mesh, floating photo rectangle,
shader compiler experiment or physics support surface was introduced.

## Invariants

Failed Swiss acquisition retains genuine WorldCover/NASA data, with no invented
fine detail. Failed regional windows are bounded to64 and need explicit retry;
404 regional unavailability does not trip the global provider breaker. Camera
cancellation/disposal never publishes an abandoned view. HTTP429 is bounded
backpressure inside the210s view deadline, not an automatic failed-cook retry.
Immutable PNG length/SHA/dimensions still gate decoding/publication. Same public
ERP keys from different providers remain separate bitmaps and ordered layers.

## Evidence

`npm test` with `AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe`:
2181 total,2180 PASS,1skip,0fail,60.806s. After readiness-code consolidation,
the21 regional/global streaming tests passed again. `git diff --check` passes.
One Codex worker implemented the disjoint pure demand planner/tests, reviewed
and integrated by the coordinator; no paid Cursor retry (provider breaker).

Local `npm run build` passed143.3s; reused verified ETOPO/BMNG/pyramid data.
App ea876ae4b9 / module fba12cb7d6, dirty parent e200057c. The build also contains
pre-existing parked shader-builder edits; it is not a clean release artifact.
No active new shader path was admitted by this photo work.

Reused existing Chrome tab1570324445 and trusted HTTPS4173. Executed:
`/tests/planet-detail-sampling-gpu.html?regional=1` after
`node tools/stage-planet-imagery-qa.mjs`. Actual local source tile
imagery/15/34497/7918, WorldCover parents and NASA parent were composed and
uploaded through the production texture owner/material sampler:

- PASS64 samples/192channels, max linear error0.018094 (<0.03 gate).
- Atlas north-south posting1.192992m; nominal acquisition0.1/0.25m is not output.
- Coarse/disabled controls changed166/167components.
- Actual production post static differences0/256half components; forced DOF/
  history controls191/192differences. Uncaptured GPU errors empty.
- `docs/evidence/planet-regional-runtime-2026-10-28/gpu-ax.txt` and `atlas.png`
  retain the real report/image. Old FBX warnings predate this QA navigation.

The QA uses an explicit small footprint and sampling height1m to isolate
source/compositor/material agreement; it does NOT validate ordinary terrain
clearance, whole-frame lighting or native parity. The shown atlas contains a
single verified fine tile surrounded by genuine coarse parents, with visible
source/coverage differences. That is not finished geographic visual quality.

## Open Gates

Rebuilt ordinary Earth was also opened in the SAME tab, Alps46.5/9.5/4500m,
Moscow55.74/37.62 actor. Actual first frames show planetary imagery, GLO-30
camera-point active, actor Jolt mesh active and atmosphere ready; the view
correctly retains WorldCover10m/LOD12 at its requested footprint, not Swiss.
Image remains visibly soft: this is NOT final quality acceptance. Reflections
were still compiling at first-frame inspection. Automated RAF remains about1Hz;
early GPU medians around67ms are not a controlled foreground performance gate.

Ordinary full readiness/fine-source image, actual terrain rather than reference-sphere
footprint/optical LOD, neighboring cold regional acquisition, seam/radiometry
quality, foreground FPS, native consumption and public deployment remain open.
Swiss data is regional; it does not supply whole-planet submeter photographs.
Global source gaps/poles retain real coarse NASA data. This milestone changes
photo selection, not global relief coverage, datum or collider implementation.
