# Primary Sky Release f8a842fc

## Delivery

Runtime revision: f8a842fc5ae5da6370f609cf6cf3f878a616c297, scoped child of
95f75e3c. CI run41031727481 completed SUCCESS. Build-push job123982798268
ran09:12:28-09:16:14 UTC on fsaint-vps-2; deploy job123984325660 completed
09:17:02 UTC. One workflow dispatch from one main push; no retry or extra
Telegram network-test notifications.

Actual public HTTPS verification with
`node tools/verify-web-release.mjs https://airengine.tech/ f8a842fc5ae5da6370f609cf6cf3f878a616c297`
passed: build-info revision/clean provenance, both HTML entrypoints, bundle
content hashes, all four UI assets. Public app.a8e3a62eed.js,
character.257f32306f.js and styles.be87a848e6.css verified. This proves delivery,
not GPU correctness or performance. Public landing and Ground scene menu were
also inspected in the existing browser tab.

Public ETOPO verifier passed the pinned manifest
d226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844 and
eight geographic binary samples. BMNG verifier passed manifest
6a3081af4b4dfaac248a42dc119ed5d21fbd15d890da7396309e3a34d393800f,
column indexes and eight global photographic samples. These are bounded HTTP
checks, not exhaustive validation of every worldwide tile or final imagery
appearance. Point-relief/world-data endpoint readiness checks passed without
requesting new preparation jobs.

## Implementation And Acceptance

Method, ownership contracts and reproducible checks:
`docs/pro-primary-sky-miss-2026-10-30.md`. Shared WGSL is consumed by browser
and native world Direct profiles; resolved native graph parameters are recorded
in manifests. Lab/non-Direct shader source and ABI remain unchanged. No relief,
imagery, quality, visibility samples or reflection settings are removed.

Clean candidate:2413 Node tests passed,0 failed,1 skipped; selected actual WGSL
Naga checks ran. Native cargo check passed14.7 s (existing warnings), NOT a
native GPU/gameplay test. Clean web build129.5 s. Avoid running generated-file
snapshot tests concurrently with Cargo generation: that creates a false race.
Stale ignored generated stages must be moved outside the active catalog, not
silently accepted by weakening the native fail-closed directory check.

Local ordinary Earth reached complete required glass/specular pipelines with
errors[], image inspected, character/free-mode toggle and return to menu
checked. Same-page Lab reentry reached required-ready/errors[] and actual
image. Existing poor planetary surface appearance and slow startup are not
declared fixed. Public ordinary Earth subsequently reached required glass and
specular pipeline readiness, with errors[] and an actual saved frame. Its
visible settings confirmed reflections ON without changing them. This proves
startup/compilation, NOT terrain visual quality: the frame does not show the
expected surface detail and the character appears detached from the surface.
No correct render/collision surface correspondence is certified. Next inspect
actual primary-hit data and height ownership, rather than declaring data HUD
readiness sufficient. The problematic appearance also existed in legacy-OFF
captures; it is not evidence that this shader change introduced it.

Evidence: coordinator checkout
`docs/evidence/planet-regression-isolation-2026-10-30/release-v6-*`.

## Performance Scope And Remaining Work

Initial fixed QA comparison38.240256->26.017792 ms GPU was SAME artifact with
the specular-reflections checkbox OFF. Glass transmission, point/global/fine
relief, imagery, shadows and atmosphere were retained. Do NOT present this as
an all-effects benchmark. DirectPrepare13.172736->0.917504 ms, with2,041,200
unobstructed RGB components exactly equal. Guarded-query successor measured
26.738688 ms, DirectPrepare0.983040 ms.

After explicitly enabling specular reflections, the successor measured
68.288512 ms whole GPU,32.473088 ms in the complete specular transport group,
and1.114112 ms DirectPrepare. A matched all-reflections OFF/ON comparison has
not yet been measured. Group cost is NOT an individual shader cost; use
gpuStagePerf=specular for further attribution. Ordinary automated RAF1 Hz and
low-clock rolling timestamps are not foreground FPS. Native window activation
was policy-stopped; no protection was bypassed to manufacture such a claim.

The08:00 Moscow deadline was missed. This release is a verified incremental
fix, NOT completion of the full platform-parity/performance/terrain goal.
Cold DirectPrepare49 s, other long NVIDIA compilations,32 ms specular cost,
terrain/atmosphere cost, CPU character work, final geographic quality and
native gameplay parity remain open. The next work should profile the actual
full-feature specular stages, not remove terrain or repeat rejected trials.
