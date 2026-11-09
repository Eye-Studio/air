# Reconstructed indirect demand boundary

## Implementation

`rhi/webgpu-pro-pipelines.js` separates requested demand from the published
reconstructed route. `setIndirectContinuationDemand(boolean)` updates CPU intent
only: no compilation or route mutation. Existing real-frame publication in
`rhi/webgpu.js` resets temporal, motion and exposure history on route changes.

Explicit preparation retains requested-ON behavior. Defaults stay unchanged:
without explicit preparation there is no owner. Exact/field APIs are unchanged.
Same-bank OFF publication waits for `pipelines.indirect`; the host must prepare
this exact replacement. Re-enable reuses the prepared owner. Settings cannot
revive an owner from a different source bank. Late preparation respects OFF.
Status exposes requested/published/prepared/effective ready independently.

Cloud/relief destination banks also inherit canonical indirect demand while
reconstruction is published. The shared preparation/readiness list is checked
again at publication, including demand growth after a target was prepared.
This prevents source-bank pinning from retiring the only valid indirect route.

## Evidence And Limits

`node --test tests/aerial-field-host.test.mjs tests/indirect-continuation-host.test.mjs`
passes 27 tests using actual Pro source with a mock GPU. Coverage includes
fallback readiness, boundary-only changes, reuse, late preparation, bank
retirement and post-stop rejection. Assembly passes. This is not GPU/FPS proof.
Independent specialist review found the destination-bank hole; it was fixed,
not waived. A delayed compiler test now proves bank publication stays blocked
until exact indirect exists in that destination. Cloud/relief focused tests,
including pending and already prepared targets: 53 total, 52 pass, one skip,
zero failures.

Full Node run63470 exited0: 5895 tests, 5856 pass, 39 skip, zero failures,
130.523s. This covers the final production change; two subsequently added
transition tests are covered by the focused run above. No concurrent Cargo
generation overlapped either Node run. Offline gl-native Cargo check20093
exited0/13.65s with existing warnings. Earlier full Node92088 also passed, but
preceded the destination-bank fix and is not its final receipt.

Final web build1227 exited0/142.8s: `app.d69316b116.js`,
`character.15000e1ba1.js`, `styles.be87a848e6.css`, dirty53ed69364 local output.
It includes the unintegrated UI working-tree files, so it is build evidence,
not a selected release, verified LAN revision or public deployment. Earlier
build19719 (208.6s/app.d57f3929db.js) preceded the review fix and is superseded.
All associated Node/build/Cargo sessions are terminal. Specialist review is
complete and the worker is closed; Cursor breaker remains in effect.

The first bank test incorrectly expected cloud OFF to restore a clear source
bank. Inspection showed cloud capability is absorbing here. The test now
checks that settings cannot revive a mismatched owner; production bank policy
was not changed.

Specialist-authored player controls remain unintegrated working-tree changes;
do not publish them as functional. Next: game-frame choice, real-view/core/mono/
coverage/optics eligibility, demand-only preparation of both routes, failure and
status UI, scene-exit draining, full-scene quality/performance checks. No native
implementation or production deployment is claimed. Full goal stays ACTIVE.
