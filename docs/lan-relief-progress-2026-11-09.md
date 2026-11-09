# LAN relief transfer and asset revalidation

## User Report And Cause

The Mac client reported `Global relief deadline` from
`character.4dbf407fdb.js` on the Windows-hosted local site. This error originates
in the9,331,232-byte global overview loader, not the astronaut FBX loader. The
old30s deadline covered the entire overview transfer and verification, even
when bytes continued arriving. The static server additionally sent `no-store`
for every asset and offered neither compression nor validators. Competition
with the17,450,288-byte character mesh can consume client bandwidth, but that
specific Mac contention has not been profiled or reproduced.

## Changes

`engine/terrain/planet-relief-stream.mjs` now distinguishes30s inactivity from
an absolute180s budget. Headers and nonempty chunks renew inactivity; empty
chunks do not. Abort is checked after every read and before publication. Fine
detail retains its separate deadline. Critical overview fetch requests high
priority where supported. Decoded size, chunk budget and SHA remain mandatory.
Encoded `Content-Length` is not incorrectly compared to decoded byte length.

`tools/static-file-response.mjs` owns raw/gzip streaming with disconnect cleanup,
HEAD length, stat-based weak ETag and Last-Modified conditional responses.
Mutable resources use `no-cache` revalidation rather than `no-store`; gzip is
negotiated for code, FBX and AIRDEM, not already compressed media. This does
not change production Nginx or claim a new HTTP/2 server.

## Local Acceptance

Only verified listener PID5772 was stopped. One hidden launcher29384 now owns
HTTPS listener31872 on0.0.0.0:4173, with the existing trusted certificate and
permanent world-data stores. Keep this server running; do not spawn duplicates.
Final web build77101 exited0/143.8s: app.1edf147b25.js,
character.06600f17a5.js, styles.be87a848e6.css, dirty8f1dad7ff localdist.
Actual trusted HTTPS `/ground/` references the new entrypoints.

Loopback checks after the build completed (TLS verification0):

| Check | Result |
| --- | --- |
| Overview HEAD |200 / raw Content-Length9331232 / ETag and Vary|
| Overview gzip |8351971wire bytes /0.437s|
| Decoded overview |9331232bytes / expected SHA28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b|
| Conditional overview GET |304 /0body bytes /0.228s|
| Mesh gzip |15936974wire bytes /0.533s|

These prove local serving/integrity/cache behavior, not the Mac's network speed
or browser recovery. The user was asked to retry the new bundle; its client
result remains pending. Do not label the remote Mac issue runtime-verified yet.

Focused15tests pass: HTTP streaming, q=0 negotiation, HEAD/304, client disconnect,
150s advancing transfer,180s absolute cap, empty chunks, parent cancellation,
timer cleanup, and compressed decoded truncation/overflow/integrity rejection.
Full current-tree Node77502 exited0:5952tests/5913pass/39skip/0fail129.887s;
the last three compressed-corruption tests were added afterward and pass in
the focused run. Native Cargo was not repeated for this host/loader-only change.
Independent worker review found no blocking regression. A noncooperative custom
reader/digest cannot be synchronously interrupted by AbortSignal; this existing
limitation is not claimed solved. No production deployment from this local fix.
