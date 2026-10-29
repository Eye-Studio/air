# Explicit Planetary Data Recovery

Bounded successor: [geo demo readiness](geo-demo-readiness-2026-10-29.md).
Terrain now tolerates proxy-generated 429 within its existing job deadline and
reconciles failed jobs against subsequently verified permanent assets. Neither
change restarts failed cooks or bypasses persistent admission. Photo metadata
and PNG proxy-429 recovery is implemented under one cancellable 210s deadline
in `engine/world/progressive-photo-source.mjs`; the browser path is only a
compatibility re-export. SHA/type/provenance checks and terminal explicit retry
remain intact. Temporary-admission recovery and runtime acceptance remain open.

## Implementation

`env/browser/planet-imagery.mjs` now exposes `retry()` and reports failed-window
count plus detailed-source unavailability. Retry is refused while IO/upload is
pending, throws after disposal, and never starts IO itself. The next ordinary
view update admits one bounded job. Accepted bitmap residency/atlas remain
untouched. Indexed pack metadata is not cleared: failed index reads are not
cached, while already verified metadata/children remain reusable.

`env/browser/streamed-detail-imagery.mjs` exposes explicit reset of the service
404 breaker. The shared owner forwards it before clearing its failed-window
admission. An explicit refresh flag also permits another load when a complete
same-key atlas contained only prepared fallback layers; full coverage does not
prove the remote detailed provider succeeded. No per-frame automatic retries
or blanket failed-cook restarts were added.

`env/browser/app.js` uses the existing geographic retry button in ALL outdoor
scenes, including Orbit. Availability includes camera relief errors, imagery
failures and provider-unavailable fallback. Busy imagery or the asynchronous
host retry disables it. One click reopens both relief owners and imagery,
retains the current surface and leaves new requests to their normal frame
admission. The label is registered in shared RU/EN settings localization.

Initial fatal boot failures still require a new scene entry; this retry handles
resident scene streaming, not a second partially constructed scene lifecycle.

## Executed Checks

- Focused imagery/service/UI checks:31 PASS, including one missing child
  recovery with only that child re-read, retained bitmap lifetime,100-frame
  failure latch, busy/disposed rejection, no IO from retry itself, recovered
  complete fallback atlas, exact actual Orbit button helper and localization.
- Full suite before the final extra fallback/UI tests:2129 total/2128 PASS/
  1 skip/0fail,52.071s, with actual Naga validator. No WGSL changed here.
- Prior ordinary Orbit compiler reached terminal base reflections:
  GlassPrepare174.370s, SpecularSolarLighting134.622s. These excessive costs
  remain OPEN. Final image has bright actor/dark tube and latched imagery404;
  NOT quality or performance accepted. Saved `orbit-ready` files under
  `docs/evidence/planet-scene-ownership-2026-10-27/`.

Final build/ordinary new-image/recovery interaction/public/native gates are
separate from these host tests. The full goal remains ACTIVE.

Local production build passes124.6s, app.0a25fd11e7.js/
character.3156b63aa8.js/styles.be87a848e6.css, built20:41:31Z on dirtybddf37bc.
Trusted HTTPS build-info matches. Cached offline native check passes0.37s/
52existing warnings; not native runtime evidence. No rebuild occurred while
the new ordinary Orbit geographic camera loaded this build. Real scene/data/
error/interaction evidence remains a distinct gate from the build.

## Ordinary Runtime

The SAME existing tab now runs finalapp.0a25fd11e7.js in ordinary Orbit with
geoLat55.74/geoLon37.62/geoHeight4500/geoSun1. The geographic camera is outside
the tube, without moving the ring actor or changing its collider. Actual image
shows Moscow river/bridges/city photos on the planetary material; ESA10m/LOD12/
two prepared layers + NASA nodata parent reports ready, error logs empty.
No build occurred during this run. The old intermediate404 is absent, but this
is a successful fresh admission, NOT an executed in-browser retry interaction.

Raw image/AX/logs: `docs/evidence/planet-data-retry-2026-10-27/orbit-moscow*`.
Image is still SOFT and not accepted for final quality. ETOPO primary HUD does
not identify the independent camera's effective field; do not infer actual
GLO30 camera activation from that label or from photographic detail. Need
explicit effective-field evidence and a mountainous oblique view next.

Automated RAF~1005ms, partial-ready GPU~91ms. Separate NVIDIA observation:
RTX3060Ti/P5/525MHz/9%/26.42W. This is NOT controlled foreground performance or
100FPS acceptance; do not extrapolate from power state. Reflection compilation
is still in progress. Keep this exact session alive instead of recompiling its
base unnecessarily. Public release and native recovery remain OPEN.
