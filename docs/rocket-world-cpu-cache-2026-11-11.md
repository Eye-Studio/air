# Rocket World CPU And Imagery Interest Cache

## Scope And Finding

`tools/rocket-world-cpu-profile.mjs` uses the authored Rocket pad camera,
the shared surface factory and a bounded real HTTPS terrain point fetch.
It measures `EngineWorld.surfaceViewInterest`, the cached view-detail sampler,
and geographic fine/point planning. It does not measure tile transfer, decode,
GPU upload, rigid capture, optics, presentation or browser FPS.

The imagery-interest sampler compared camera basis lengths with exact equality.
Ordinary orthogonal rotation changes their last bits. This incorrectly bypassed
the existing 100 ms IO-interest cache: the slow-turn case queried on 56 of 80
frames instead of 14. This is a real CPU cache bug, not a proven explanation
of the reported approximately 333 ms Rocket browser frame.

## Implementation And Invariants

`engine/world.js::createSurfaceViewDetailSampler` now compares basis lengths
separately with a relative 1e-12 tolerance. Body, projection and query identity,
camera jumps, significant direction changes and the 100 ms refresh still
invalidate the cache. A 1e-8 basis scale change invalidates immediately.
This tolerance applies only to an IO interest hint; renderer rays, physical
coordinates, terrain data, collision and shader precision are unchanged.

`tests/world-view-detail-sampler.test.mjs` covers 300 rotating frames with
ULP-scale basis jitter and an independent meaningful scale-change case.

## Measurements

Raw receipts: `docs/evidence/rocket-idle-attribution-20261111/world-cpu.json`
and `world-cpu-after.json`. Each records 20 warmup plus 60 measured frames
per case, input hashes, query counts and raw timings. The real terrain packet
hash is identical before and after. Setup/fetch is separate from timed work.

| Case | Before median / P95 ms | After median / P95 ms | Queries before / after |
| --- | --- | --- | --- |
| Stationary | 0.0169 / 0.1691 | 0.0160 / 0.1652 | 14 / 14 |
| Millimetre drift | 0.0216 / 0.3154 | 0.0225 / 0.3309 | 14 / 14 |
| Slow turn | 0.2840 / 0.4708 | 0.0235 / 0.3830 | 56 / 14 |

`tests/rocket-world-cpu-evidence.test.mjs` recomputes summaries and checks both
source states and unchanged packet identity. `tests/helpers/world-sampler-history.mjs`
authenticates an exact inverse of this edit for earlier immutable CPU receipts;
it rejects unrelated source drift rather than repinning old results.

Root focused checks: 56 pass, zero fail/skip. Selected release full suite:
3583 tests, 3572 pass, 11 skip, zero fail, 64.291 s. No shader or native source
changed; no new native or GPU execution claim accompanies this JS IO fix.

Selected runtime commit: `261b0b2b1bd66e9b8accca8153c28ecf8148060b`.
Deploy run: `42906564402`, completed successfully. Independent trusted HTTPS
checks confirm this exact clean revision on both `https://airengine.tech/`
and `https://192.168.2.80:4173/`: both entry pages, five bundles and four UI
assets. LAN received the 12 already verified CI files, immutable assets first,
HTML then build identity last. Old immutable assets were retained. No server
restart or browser input was performed. App bundle: `app.5e25b97e55.js`.
Receipts: `docs/evidence/rocket-world-cache-release-20261111/` (`deploy.json`,
`public-delivery.json`, `local-delivery.json`). These qualify file delivery,
not image correctness, GPU errors or game FPS.

## Remaining Gate

The user requested independent verification, not another screenshot request.
Browser control is unavailable under the current URL-policy restriction; do
not substitute CDP or shell browser automation. Existing tabs remain untouched.
Whole-frame Rocket FPS, rigid/output/optics cost and streaming/decode/upload
remain open. Do not describe this cache fix or partial frozen GPU core as a
resolution of the 3 FPS report.

## Independent Runtime Wiring Audit

Nash completed a bounded read-only audit of research HEAD `370218546` with
the coordinator's existing edits, not an authenticated execution of the
selected runtime. No measured FPS cause was established. Rocket mesh/texture
upload is initialization-only (`env/browser/rocket-world.mjs`); unchanged
point-frame offsets skip writes and stable-size frame targets are reused.
Rigid draw reuses uniform buffers and uploads 416 bytes per ordinary draw.
Relief publication does allocate and upload a full-capacity packet, but stable
keys and consumed-ready guards prevent demonstrated steady-idle churn.

The important missing cost is full frame output: `rhi/webgpu.js` copies a
full-target rgba32float depth attachment before rigid rendering, then may run
output/DOF/resolution, post and blit. These were absent from the partial core.
Do not blame them without timings. Browser resolution is viewport divided by
pixelScale (1-4), not the fixed 512x320 probe; persisted settings are unknown.
The next probe must preserve actual settings and include these passes plus
allocation/upload counts and queue/CPU timing. Do not present the source audit
or a headless small-target result as actual browser performance acceptance.
