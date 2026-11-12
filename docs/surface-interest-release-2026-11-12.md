# Bounded Planet Residency Hints

Shared `engine/terrain/surface-interest-sampler.mjs` bounds centre-camera IO
interest sampling to100ms during small motion. Browser adapter exposes its
factory; app uses it only for camera terrain residency and imagery demand.
Rendering, collisions, autofocus, physics and ray visibility never read cached
hints. Current FOV/render height still recompute planning pixel scale each frame.

Provider identity, body configuration, time reversal, accumulated displacement
>=min(1m,10% positive prior range) or forward dot<.99 force immediate refresh.
Results/vectors/config are snapshotted. Providers are immutable; replacing the
published terrain field creates a new query and invalidates immediately.
No timers, workers, GPU resources or teardown jobs are introduced.

Selected34focused tests PASS: actual host block, no-consumer skip, mutation,
time/provider/body/turn invalidation and imagery/frustum planning. Isolated
browser port bundle PASS19inputs/95943B; sampler inclusion checked. No rootdist
or browser interaction. Full packaging is delegated to normal CI gates, not
claimed from that isolated bundle.

Earlier research CPU control with actual v4 field observed180->30queries and
23400->3900field samples over three60request cohorts, exact refreshed results.
Those counts are prior component evidence, NOT a selected browser-FPS result
or solution to stationary Rocket3FPS. Reused hints are intentionally earlier
IO interests, not represented as current exact intersections. Native host
integration and whole-game performance acceptance remain open.

Independent review found no narrow promotion blocker. Existing host assumes
fixed body radius/model over scene lifetime when constructing the ray-query
closure. Mutable-body support needs its query-identity key extended separately;
this scheduler does not claim to fix that preexisting limitation.
