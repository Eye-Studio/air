# Public Photo Hierarchy Release 322f1835

## Delivered Revision And Data

Deploy40619050885 on exact322f18353a37ece26ba1564390053e51a0ef25d7
TERMINATED SUCCESS. Build122588306719 and deploy122589452336 completed
successfully; no rerun, cancellation, manual Telegram test or runner change.

Actual trusted public HTTPS verifier accepts exact revision, landing/game HTML,
bundles and UI assets. Served builtAt02:10:02.727Z, app3468ec044f/module
810cc9f2ae/stylesbe87a848e6. The module is the accepted936852-byte photo
implementation, unlike the previous publicfede14f7af. Evidence web.json is the
actual verifier output, not a hand-authored deployment assertion.

The CI public verification step executed web/ETOPO/BMNG/pyramid and both service
--prepare gates. Extracted successful receipts preserve actual WorldCover
imagery/12/4952/779,473961B/SHAbee62962e8c95806f4bd4f6ca7895b424813526c8b5552d4b19072fc6b8ad1fc,
and point terrain/16/2880/1072,1052676B/pinnedSHA
c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1.
Coordinator non-preparing public probes also return ready. No extra source
cooking was triggered to collect these records.

## Actual Build Cache

Completed build job started02:07:18Z/finished02:10:46Z:208seconds total.
Actual BuildKit log marks ALL FOUR expensive preparation RUNs CACHED:
ETOPO, NASA BMNG base, BMNG LOD pyramid and annual WorldCover detail.
`data-stage-cache.json` preserves each command and its corresponding CACHED
line, rather than inferring reuse from a fast elapsed time.

This is CI/data-cache evidence, NOT renderer shader caching or scene FPS. The
previous d267 build actually spent2713.5s/2347.2s on BMNG/pyramid. Stable data
stage inputs now demonstrably allow a browser-only update without recooking
them. Docker daemon cache persistence across future runner loss is not proven;
there is still no registry cache exporter. Do not invalidate these expensive
stages to change browser acquisition or repeat a successful release.

## Browser And Acceptance Boundary

Source2237Node/NagaPASS+1skip, controlled six-photo GPU recovery and ordinary
local six-layer installation belong to docs/planet-photo-parents-2026-10-28.md.
The local ordinary compiler subsequently REALLY finished (reflections ready,
specularCompose54ms); full-ready AX saved before exiting normally to menu.

Same browser3/tab1570324445 then opened the ordinary PUBLIC scene=earth URL,
actor55.74/37.62 and free camera27.9881/86.925/12000datum, no qa flag.
Public first frame shows actor Jolt terrain/waits0 and atmosphere ready; remote
camera/photographic data were still preparing at the initial observation.
Public default lens7mm differs from local23mm, so layer LOD and frame timings
must not be compared as an A/B. Detailed public image/readiness remains pending.

A prior attempt to activate native Chrome via Computer Use was stopped because
its window URL could not be identified safely. Do not retry that native action,
change security settings or infer foreground FPS. Subsequent normal browser-
aware reads/navigation of the explicitly known tab succeeded; this did not
activate the OS window or complete foreground performance acceptance.

Evidence: docs/evidence/planet-photo-public-322f1835-2026-10-28/.
Source gaps/photographic quality, controlled FPS, native planetary consumers
and ALL other full-goal gates remain OPEN. Green release/data checks do not
prove the final whole-planet image or game/native/water/VR parity.
