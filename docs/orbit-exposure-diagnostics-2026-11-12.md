# Ordinary Orbit Exposure Diagnosis

User-reported missing orbital stars remains OPEN. Existing7view fixed-exposure
and half-storage GPU probes must not be repeated as ordinary orbit acceptance.
`docs/stellar-storage-2026-11-11.md` already proves that recorded NVIDIA stellar
subnormal values survive the tested half-storage chain, not perceived visibility.

Important source distinction: selected productionb2c293a2c already includes
`classifyDarkEmpty:true` meter generation/decoding from de51440cd. Root research
meter is older. A valid wholly dark frame in production returns1e-4/darkEmpty,
not null; it targets maximum160 exposure after adaptation. Mixed lit Earth/ring
views intentionally retain black-tail rejection. The documented.984 vacuum
daylight fallback matters only when the GPU measurement is missing/stale/disabled
or invalid, not as the settled wholly-dark production policy.

## Missing Evidence And Instrumentation

Actual ordinary Orbit autoISO, adaptation history, frame dimensions and final
display must be captured. Existing precisionQA views disable autoISO and cannot
settle that issue unchanged. No brightness floor, altitude mask, sky suppression
or stellar source-energy change is justified from code inspection alone.

`env/browser/app.js::captureSceneDiagnostics` now exports the latest CPU exposure
decision through the EXISTING explicit diagnostics download. It includes source
manual/gpu-meter/fallback, RAF time, selected input/filtered luminance, target and
current exposure, iris/ISO and the selected meter snapshot (sequence, measuredAt,
samples and optional production darkSamples/darkEmpty classification).
The selected measurement is retained from the decision, not repolled on export.
Scope explicitly warns that the latest CPU decision may not match the last
presented GPU frame. Existing encoded-view uniform words remain separate.

Only scalar diagnostics and a reference to the existing immutable meter snapshot
are updated during rendering; there is no extra per-frame object, GPU pass,
readback, shader or global observer. Export allocation remains click-only.
14host/export/actual-camera-branch tests passed. Dark-empty test supplies a mock
production snapshot: it proves decision recording, NOT actual GPU sky behavior.

Next inspect a real bright-Earth to dark-space ordinaryOrbit transition, including
meter age/source and current/target exposure alongside image and rendered uniforms.
User browser tabs were not touched. This instrumentation is research-only until
selected release/build; no production, native/mobile or FPS claim is made.

## Selected Publication Followup

Selected main8c32928ef1488172197235e884fd56fd611a0b4a contains the isolated
browser recording/export change, not the surrounding research renderer.
11 selected camera/export/meter tests PASS; ES2022 transform PASS (83970B),
not a full local build. Independent review found no startup TDZ, per-frame
allocation, extra GPU poll/pass, exposure formula or image policy change.
`selectedMeter` can retain a stale observation under fallback; `source` is the
authority for whether GPU luminance was actually used. No star brightness boost.
Deploy43186865024 completed SUCCESS (build-push and deploy). Independent
trusted HTTPS verification confirmed exact revision, six bundles and four UI
assets. BuiltAt2026-11-12T08:57:39.040Z; app.854ba1c74b.js1884444B,
character.3313d034e6.js1132567B. This verifies delivery, not GPU or appearance.
Delivery CLOSED: do not repeat deploy, run polls or Telegram test messages.
Original ordinary-Orbit image/adaptation issue remains OPEN.
