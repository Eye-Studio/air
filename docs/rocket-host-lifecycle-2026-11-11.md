# Rocket Host Lifecycle Checks

## Real Camera Residency Feedback

`tools/rocket-camera-lifecycle-profile.mjs` loads the authored Rocket's actual
actor field and its camera source through trusted LAN HTTPS. Unlike the frozen
GPU fixture, it feeds each published surface back into subsequent CPU view rays,
requests and publication checks. It publishes schema4 once, then runs stationary,
millimetre-drift and slow-turn cases, 20warmup plus80measured steps each.

All300 steps retain the resident camera key and schema4. The seven initial HTTP
source responses are200; no later source request, preparation or publication
occurs. Total counters: one preparation, one commit, one disposal. Median/P95
synchronous view-interest/request/publication-check cost in milliseconds:

| Case | Median | P95 |
| --- | --- | --- |
| Stationary | 0.0876 | 0.3284 |
| Millimetre Drift | 0.5331 | 1.0613 |
| Slow Turn | 0.3963 | 0.9623 |

Receipt, raw timings, source request hashes and five bounded source snapshots:
`docs/evidence/rocket-camera-lifecycle-20261111/`. The receipt test recomputes
every timing summary and verifies counters/field/readiness/source identities.
This does not establish the complete browser workload: GPU transactions use a
counter-only port. No physics/imagery/RAF/interface, GPU-bank migration or first
publication CPU duration is qualified. It rejects stationary camera rebuild
churn in this authored CPU scenario, NOT all causes of the user's3FPS.

## Fallback Exposure Host

Independent Codex validator Carson added only
`tests/rocket-exposure-host-cost.test.mjs` and ran5passing tests. The actual
extracted host functions issue six openness rays per estimator call, testing
all scene boxes and at most32spheres plus the body. Missing/stale metering
uses this fallback each autoISO frame; fresh metering and manual exposure do
not. For120synthetic frames with3boxes/32spheres:720rays,2160box checks and
23760sphere checks. No terrain scan was found in this path. Uncapped scene
boxes still scale linearly. Source/call-count evidence only, not measured CPU
or ordinary FPS; no implementation change justified from these counts.

## Result And Next Gate

No production renderer/simulation change accompanies these checks; they must
not trigger an unchanged deployment. The broad goal and Rocket3FPS remain OPEN.
Next valid GPU qualification is ordinary async v3-to-v4 source-bank publication,
including ready-state transition and full frame cost before/after. Prior GPU
captures started directly in a prepared pair bank, so do not cover that path.
Do not repeat the unchanged successful initial-bank or CPU idle measurements.
