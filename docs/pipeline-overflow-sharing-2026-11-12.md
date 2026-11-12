# Pending Pipeline Overflow Sharing

## Implementation

`rhi/webgpu-pipeline-cache.js` now separates the lifetime of in-flight exact
contracts from the bounded retained pipeline LRU. Previously, when every retained
entry was pending, overflow requests were absent from the lookup registry. Two
identical overflow requests could therefore validate and compile twice.

The device-local `inFlight` map coalesces those requests until settlement. It
uses the existing exact source, entry point, constants and layout key. Overflow
results remain unretained after settlement; this does not increase ready-cache
capacity. Hits cannot accidentally promote overflow into the retained LRU.
All consumers contribute their synchronous lifetime guards. Layout pruning
includes pending overflow contracts. Settlement clears guards and the in-flight
record; device retirement/loss invalidates both registries. GPU work already
submitted is not cancellable, and active-build accounting drains on settlement.

## Verification

`node --test tests/webgpu-pipeline-cache.test.mjs
tests/pro-session-pipeline-cache.test.mjs tests/webgpu-device-session.test.mjs`
passes all 33 tests. Three new regressions cover overflow coalescing with a live
replacement consumer, all-closed rejection/retry, and device retirement with
both cached and overflow work pending. Executing the expanded cache tests with
the previous HEAD cache source fails all three new identity assertions.

`node native/tools/validate-pro-passes.mjs` passes assembly/name checks only.
No WGSL, bindings, native backend, scene content or quality policy changed.

## Limits

This proves removal of duplicate API work for the tested overflow condition,
not its occurrence in the user's ordinary scene. No new GPU measurement or
browser startup/FPS acceptance was performed. The reported NVIDIA 33% stall and
Rocket 3 FPS remain open. This is an in-document device cache, not a persistent
cross-launch shader binary cache. Root dist and existing user tabs were untouched.

## Selected Delivery

Clean-main promotion `715e99b0b912b28198d911f8c509b8aa7c40f78e` includes only
the overflow registry fix, three standalone regressions and skill/documentation.
It does not promote research diagnostic counters, shaders or mobile changes.
22 selected lifecycle tests pass; both ESM browser bundles have no warnings.
Independent review found no promotion mismatch or lifecycle defects.

Deploy `43213006244` completed SUCCESS. Independent trusted-system-CA HTTPS
verification passed exact revision, six bundle contents and four UI assets.
BuiltAt `2026-11-12T11:56:11.443Z`; `app.c31d04c0ac.js` 1884867 bytes,
character bundle unchanged `character.dfef26eb70.js` 1132999 bytes.
Delivery is closed: do not repeat deploy/Telegram network-test notifications.
No ordinary browser image, cold-start timing or FPS acceptance follows from
public content verification. Full original goal remains active/incomplete.
