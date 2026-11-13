# Ordinary browser presenter trial

Local explicit query `framePerf=1&solarHistory=1` now requests managed solar
history for dry Rocket only. Policy in env/browser/solar-history-policy.mjs
requires unique flags and loopback hostname; public/default scenes do not enable
it. Initial RHI receives dryWaterSource:true only for this admitted trial.
This source policy is not a user-visible default setting or release promotion.

engine/render/solar-history-session.mjs owns host preparation/retirement state.
Presenter updates it outside frame encoding; preparation starts in a microtask
after the synchronous frame completes. Canonical rendering continues until ready.
It coalesces resize/source changes, serializes retirement before replacement,
does not retry an identical failed spec, and closes late prepared owners safely.
Steady ready/idle updates do not enqueue new preparation microtasks.

Eligibility excludes stereo/comparison, optical frames, custom primary surfaces,
clouds, path solver, generated/skipped frames and dimensions above4096. Pending
source changes remove the active reference immediately. Full tracked SCN3 plus
owner-derived uniform projection are requested, never a host lane list.

RHI releaseAtmosphereSolarHistoryPass refuses active-frame/foreign retirement,
deduplicates calls, marks retiring owners unrenderable, waits for queue fence and
submission drain, then disposes/removes the owner. Failed fences retain resources
and permit retry. Renderer disposal waits for pending retirements. Prepared owners
report source currency; readiness falls back rather than packing a stale source.

App teardown closes the associated session before disposing its renderer, after
yielding for menu repaint. The session does not own game simulation or assets.
No shader algorithm, shared game control or physics was duplicated into the host.

## Verification And Limits

48 focused CPU tests pass: actual presenter plus session, source/owner guards,
deferred prepare/retire/close, coalesced resize, failed-spec suppression, viewport
fallback, existing mono/stereo rigid, plume, optical and timing behavior. Independent
review found no concrete scoped lifecycle/race defect. Current module entry bundles
as browser ESM into .air-agents/solar-host-esm-20261114/modules.mjs. An earlier IIFE
probe warned about pre-existing import.meta dependencies; it is not a valid browser
artifact and was replaced by the ESM check. Root dist and HTTPS4173 are untouched.

This is NOT browser GPU/input/FPS/startup acceptance. No local server restart,
new browser tab, production deployment or default activation occurred. Previous
headless full-RHI Rocket results do not qualify this new session/retirement path.
Next build/serve an isolated ordinary browser candidate, inspect GPU errors/image/
actual reuse/FPS and scene exit/resize/source transitions before promotion.
