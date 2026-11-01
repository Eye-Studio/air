# Exclusive Mesh Body Source Candidate

## Why This Is A Different Experiment

The actual prior live fallback variant completed SpecularSolarLighting in
525163 ms. Full console/retirement evidence is retained in this directory's
`fallback-525s-and-retirement.json`. Its lease released with pending0 before
the next test. That route fails startup acceptance; do not repeat the unchanged
pipeline or present its successful compilation as useful startup performance.

`planetMeshExclusive=true` is a shared SOURCE-ONLY candidate requiring aggregate
world/full capability. It is NOT selected by the RHI or ordinary game. The
current ordinary/default shader bytes remain unchanged. This experiment removes
canonical global-height-field intersection definitions/calls from the reachable
mesh body source, rather than retain both expensive algorithms in one module.
This is a compiler-cost hypothesis, not a proven explanation of the old525s.

## Implementation And Invariants

`planet-mesh-aggregate.mjs` optional `maskBody` filters each leaf candidate
before updating nearest distance OR early any-hit return. Reject body hits at
or below10mm and hits owned by local terrain footprints. Rejected nearest
triangles do not hide later uncovered triangles, even within the same BLAS.
The existing canonical triangle predicate, slabs and entry-rebased FMA remain.

Carry original world `ro` explicitly through body wrapper -> aggregate -> TLAS
-> leaf, plus the TLAS entry shift. Never reconstruct it by `ro-uCamPos()` then
adding the camera: a retained f32 counterexample loses .25m and changes footprint
ownership. Mask distance is leaf t + entry shift, not local leaf t alone.

`planet-mesh-body-adapter.mjs` exclusive wrappers preserve the exact local patch
minimum/nearest/tie/material tail and packed winding normal. No canonical
fallback functions remain. Invalid header returns a miss: therefore this source
MUST NOT be selected without atomically owned ready geometry, and must switch to
a canonical pipeline bank before invalidating its data. That host admission is
NOT implemented by this patch. Existing fallback mode retains its old behavior.

## Verification And Next Gate

Independent tests cover19 cases, including the original-position counterexample,
masked-nearest continuation, shifted distances, any-hit ordering, default byte
stability, normal/local tail and capability rejection. Eleven complete production
modules (five Direct/five Specular/trace) pass Naga. These are not GPU execution,
canonical field approximation, HDR, image or game performance proofs.

`tools/stage-planet-mesh-exclusive-compile.mjs` freezes the exact committed
shader inventory using the existing shared compiler-fixture callback lifetime.
Transport loader AND adapter registrations import from that owned snapshot;
real RHI layout contracts are read there. No live cached module imports or
post-hoc hashes as a substitute for the frozen source. The existing parent-fine
fixture keeps its default assembler. One exclusive full Solar pipeline only;
matched fallback source metadata is recorded but that pipeline is NOT rerun.
It is not authenticated as the historical525s runtime module.

The next actual gate is full production pipeline creation with the real layout,
not a small query kernel. Desired <=5s is a candidate continuation gate, NOT a
claim of universal one-second compilation or whole-game startup acceptance.
Cache/order remain uncontrolled; fail the route if it is still slow. No default
or public promotion before numerical masks/source quality, atomic host bank,
moving HDR and whole-frame GPU evidence. No extra browser/server/native game
instance is needed; reuse the existing QA tab after normal retirement.
