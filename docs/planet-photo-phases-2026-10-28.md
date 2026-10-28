# Planetary Photo Loading Phases

## Finding And Scope

Public322f1835 ordinary Earth at actor55.74/37.62, camera27.9881/86.925,
12000m datum reached atmosphere/reflections ready and camera GLO30 active,
but photographic status remained loading beyond1700observed scene frames.
The screenshot still lacked photographic detail. A ready server PNG and green
release checks therefore do not prove an installed planetary photographic layer.
The public lens7mm differs from earlier local23mm, so this is not a matched A/B.

The browser host now exposes passive phases through stats and the existing
framePerf terrain HUD: parent-images, parent-compose/upload, photo-fetch/read/
verify/decode, atlas-compose/upload, photo-source and idle. Pixel transport
includes the actual key, expected/received byte counts and phase age. The source
phase without pixel activity means provider preparation/metadata or a cached
transition; it is not itself evidence of a stalled PNG request.

No new timer, request, shader, surface or GPU pass is introduced. Existing
serialized publication, cancellation, integrity checks and residency ownership
remain unchanged. Stats return detached phase snapshots; provider wrappers
snapshot each child once. Phase cleanup follows actual task settlement, not an
observer timeout. This is diagnostic instrumentation, NOT a root-cause fix or
claim of faster loading, complete coverage, native parity or FPS improvement.

## Checks

`node --test tests/planet-imagery-phase.test.mjs tests/planet-detail-host.test.mjs`:
Initial11PASS; final broader focused set32PASS, including late-decode disposal.
Controlled deferred fetch/body/hash/decode prove exact phase transitions,
byte progress, immutable snapshots, retained bitmap reuse and failure cleanup.
Deferred planet composition/upload prove separation from acquisition and idle
after actual settlement. Full suite with AIR_WGSL_VALIDATOR set:2241total,
2240PASS/1skip/0fail,57320ms. Normal npm build completed148.5s, local dirty
1f20c825/app3f0360492f; parked experiments are not accepted by that build.

Same existing browser tab subsequently opened ordinary local Earth with the
instrumented host. Actual phase/image acceptance is pending; do not substitute
the mocked ports or successful bundle for runtime acceptance. The full goal
remains active, including real whole-planet quality and native integration.
