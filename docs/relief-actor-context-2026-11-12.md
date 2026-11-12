# Actor coordinate reuse (QA only)

`tools/helpers/relief-actor-context-source.mjs` transforms the pinned assembled
v4 field. Within one globalReliefField invocation it computes the actor frame
and pointHeightCoordinate once, feeding both pointHeightSample and the actor
mask. Parent height, camera sampling, mask tail and field composition preserve
their expression/call order. Eight canonical function hashes reject drift.
No query cache, geometry approximation, traversal/cap change or global scheduler.

The hypothesis is reduced repeated arithmetic in the dominant terrain field.
The compiler may already eliminate this work; source duplication is not proof
of repeated GPU instructions or a speed improvement. Shared materialization
can also change rounding, so source tests do not establish image correctness.

Four actual-fixture source tests pass. Together with the timing helper and
prior cooperative-evidence tests: 12 tests pass. Production source unchanged.

Full selected-RHI test is live: session 79853, parent 4104, child 17628,
output `.air-agents/atmosphere-actor-context-full-20261112`.
Use AIR_RELIEF_ACTOR_CONTEXT=1, AIR_ATMOSPHERE_STAGE_TIMING=1,
AIR_ROCKET_ATMOSPHERE_BUDGET=1, near-ground/UI/residency/view/Sun flags1;
counter/gather/tile/fixed/horizon/scalar/cooperative flags0. The runner compares
original bounded atmosphere against the private-output transformed pass on the
same frozen horizon data and requires byte-exact HDR. Timing covers actual
canonical and candidate dispatches, not shader compilation or browser FPS.
Poll this owner; do not start a second GPU job. Runtime acceptance is pending.
