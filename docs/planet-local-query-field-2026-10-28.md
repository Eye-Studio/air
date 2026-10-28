# Certified Local Field For Planetary View Queries

## Correction To Earlier Acceptance

The bcacbc58 budget-only candidate FAILED ordinary FOV120 acceptance. The
earlier source probe reconstructed only the camera ETOPO/GLO30 field, whereas
the game publishes a protected actor+camera composition. With actual actor
Moscow16/3481/548 and camera Himalayas16/4270/992, the composed trace bound is
27.3019066. Both192and256global-bound queries exhaust a corner. Do NOT promote
bcac/989as a complete fix or infer success from the simpler single-field probe.

Updated tools/verify-relief-view-demand.mjs now reconstructs BOTH real point
fields and both fine ETOPO parents through composeReliefInterests. It verifies
each receipt SHA and compares global192/global256/new local selection. Saved
full-field-local-selection.json is the actual new reproduction and CPU timing.

## Implementation And Safety

composeReliefInterests exposes traceFieldForBall only for a composed field.
An eye-centred ball covering the entire bounded30km ray gives a conservative
geographic cap. Select the original camera field ONLY if that complete cap is
disjoint from BOTH the actor fine rectangle+blend and point support+maximum
allowed64-cell moat. Longitude wrap and polar caps are explicit. In that domain
the composed sample is exactly the camera sample, including its own point blend.
Overlaps/invalid caps retain the full published field and conservative bound.
Unchanged primary identity is preserved. Point-layer wrappers clear inherited
selectors; a selector certified before adding a layer is no longer valid.

relief-view-query caches the selected field packet in a WeakMap and retains
the existing16exact-ray memo,256hard step budget,30km range and5cm tolerance.
Selected min/max must lie within published bounds. No shader/packet ABI,
rendered geometry, authored actor surface, collision or Jolt state changes.
This is a query optimization over the SAME planetary surface, not another mesh.

## Checks And Open Gates

Focused20PASS. Added selector seam/pole/overlap/identity/packet-immutability
checks; existing point preservation tests still pass. The first full run caught
a selector fallback identity issue; fixed wrapper self-return and reran focused
tests plus the COMPLETE Node/Naga suite with dot reporter: exit0. No failure
count is hidden by piping the command. Module assembly had passed before the
identity-only correction; final normal build/new source browser remain OPEN.

Actual full-field reproduction now gives old global192null/194samples, old
global256null/258samples, local full-footprint1412samples/zero unresolved,
four actual photographic demand keys and nine covered footprint samples.
Moving CPU timings are isolated Node queries, NOT browser GPU/frame FPS.

Publicb701 remains delivered and was actually observed going partial1/6 ->6/6
at FOV55 with errors[]; reflections subsequently REALLY finished before exit.
The next ordinary local bcac run at FOV120 remained loading/idle and failed
acceptance. Its menu reflection OFF request did NOT prevent background
reflection compilation, so do not label that run reflections-disabled.
Current browser controller lost its debugger attachment after runtime reset;
the known localhost tab still appears in inventory but cannot be read/claimed.
No browser restart/new tab/native activation/security change was attempted.
Preserve that live instance until authoritative readiness can be read again.
Current local dist still contains bcac, NOT this new selector. Nothing new has
been promoted to main. Whole-planet quality/native/full goal gates remain open.
