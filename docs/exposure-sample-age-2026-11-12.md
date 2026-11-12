# Exposure Sample Age

Concrete asynchronous freshness bug: the meter previously timestamped only
readback completion. A frame encoded at0ms and returned at4000ms was accepted
as fresh for another3seconds, although its source frame was already stale.
The actual browser-branch regression failed before the fix (gpu-meter instead
of fallback for an old sample with recent completion).

The shared browser RHI now retains sampledAt at successful meter encode,
captures it locally for the matching submission and publishes it only after
existing generation/disposal/decode guards. measuredAt remains completion time.
These are host-clock timestamps, NOT GPU timestamps or exact sensor time.
Encoding time is conservative if submission itself is delayed.
Browser freshness uses sampledAt ?? measuredAt for backwards compatibility,
requires age >=0 and <3000ms, and preserves timestamp0. Legacy snapshots still
work. Diagnostics export retains both timestamps without another readback.
No new shader/pass/readback/allocation or exposure formula changes.

Verification:17 focused research tests and13 selected-main tests PASS;
selected ES2022 transforms app84006B/meter1880B PASS. The tests cover a4second
readback delay, old/future sample rejection, legacy fallback, manual exposure,
invalidation/disposal and invalid-readback nonrenewal. Selected dark-empty
classification policy is retained, not overwritten with older research source.
An older research CPU-cost fixture needed its real render timeMs binding after
the prior diagnostics addition; no work-count assertions were changed.

Independent review confirms the asynchronous-age issue and lifecycle safeguards.
No ordinary Orbit image, physical GPU delay, FPS or missing-stars acceptance
is inferred from fake-device/source-branch tests. Native has no matching
asynchronous browser meter path requiring this field. Delivery pending.

## Delivery

Selected main2b35068fa15c72dd792fcc020fcbbc82ee986bf9, deploy43188145748
completed SUCCESS. Independent trusted HTTPS verification confirms exactrevision,
6bundles and4UIassets. BuiltAt2026-11-12T09:06:40.648Z;
app.f29120f246.js1884601B, character.06b2620649.js1132593B.
Delivery CLOSED; no repeated deploy/poll/Telegram tests. This is code and
delivery acceptance of asynchronous age semantics, not an ordinary Orbit image
or FPS measurement. Rootdist/local4173 and user tabs remain untouched.
