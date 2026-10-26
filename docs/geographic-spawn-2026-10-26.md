# Authored Geographic Game Starts

`?scene=earth&globalRelief=1&spawnLat=46.5&spawnLon=9.5` authors the actual game
start in the Alps. This is not a camera-only visit. Initial terrain, house,
spheres and player are built at these coordinates from the global EGM2008
source before Jolt starts. Default spawn remains23N/0E.

`engine/bodies.js::createDefaultWorld({spawn})` owns validated, copied,
longitude-normalized world data. No browser APIs are used by the world layer.
`env/browser/scene-location.js` parses only the explicit start parameters;
rejects incomplete, duplicate, nonfinite, out-of-range or unsupported inputs.
Global relief must explicitly be1; local fixed DEM/Lab/Orbit/Lake/Rocket cannot
silently reuse this start. Invalid requests reach the boot failure UI, not an
uncaught early script exception. `env/browser/app.js` passes the authored start
into the shared world and displays loaded anchor coordinates/source height.

`geoLat/geoLon/geoHeight` remain strictly camera-only. Example reproducible view:
`?scene=earth&globalRelief=1&spawnLat=46.5&spawnLon=9.5&geoLat=46.5&geoLon=9.5&geoHeight=20000&geoSun=1`.
Height is above the authored reference sphere, NOT above the local terrain;
low camera heights can be below mountains. geoSun1 authors overhead QA daylight,
not normal time-of-day. No GPS permission or automatic location acquisition.

## Evidence And Limits

- `tests/world-spawn.test.mjs`: copied/default data, axes/frame integrity,
  longitude, numeric validation and poles.
- `tests/scene-location.test.mjs`: query routing/validation and separation from
  camera coordinates, with no IO.
- `tests/geographic-scene-surface.test.mjs`: actual permanent ETOPO and actual
  shared game factory at Alps/Himalaya/north/south/date line. Every authored
  sphere uses the same mesh height; mismatched spawn/patch is rejected.
- Full Node suite1571PASS15skip1586total; production build PASS.
- Existing QA1570324445 loaded Alps; actual Jolt ownership, waits0, anchor
  46.50000/9.50000, EGM2008=2065.1m; no new boot/console error. Screenshot and
  state under `docs/evidence/geographic-spawn-2026-10-26/`. Image is broad/blurry
  fallback, NOT detailed mountain/photography acceptance. Background1fps is
  NOT foreground performance evidence. QA returned to clean menu.
- Photo window imagery-window/7/134/30 timed out0/4 in browser. One bounded
  terminal WMS GetCapabilities probe also received zero bytes in15s. This does
  not prove NASA globally down or a renderer failure; no VPN/security changes,
  downloader retry loop or fake higher-resolution texture was substituted.
  Four original permanent spawn images remain the only seed photo window.
- The official WMS/WMTS endpoints remain documented by
  [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/access-basics/).
  Actual provider reachability and permanent imagery expansion remain OPEN.

Cursor geographic-scene-spawn-20261026-v1-b3b09f7d completed144s, only the two
parser/test files. Coordinator reviewed and integrated, implemented world/host
and actual-source scene tests and owned browser acceptance. No paid retry.
Native UI/start configuration is not ported; the pure world data API is shared,
not proof of native geographic-start or detailed terrain parity.

## Previous Release Delivery

Runtime d3a4cae8287baf2f8bea84b19e5e5792b65171d8 is now verified PUBLIC.
Actions40374798849 succeeded: build121754807531, deploy121755520691,
fsaint-vps-2, finished2026-10-26T18:08:32Z. Actual trusted HTTPS revision,
landing/GROUND references, exact bundles/UI assets, photo manifest/fourJPEGs and
global ETOPO bytes pass. Reports under
`docs/evidence/global-terrain-publication-2026-10-26/public-{release,geography-assets}.json`.
GitHub returned one transient502 before a successful re-poll of the SAME run;
deployment was not restarted. Public GPU/image/FPS remain unaccepted.
