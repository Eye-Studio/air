# Welded Orbital Contact Surface

## Reproduction

Real Jolt WASM travel across the major-arc cell boundary near324.25m produced
an artificial tangential normal component about-0.079 and outward radial launch
about0.528m/s. Peak separation was17.49mm ordinary and18.32mm at translated world
coordinates. The speculative contact could still report grounded. Convex-radius
and speculation controls are documented in the primary orbital-rib-motion note;
no speculative-distance, gravity, speed or contact tolerance was relaxed here.

## Implementation

`engine/physics/ring-shell.js::tessellateRingShellMesh` shares indexed vertices
across major-arc cells and the wrapped tube circumference. Inner triangles face
the cavity, outer triangles face out; caps exist only at patch terminal ends.
The old compound of separate convex hulls exposed artificial internal end edges.
The mesh retains authored125m inner radius,0.25m wall thickness, existing chord
error, active patch coverage and anchor-relative double-precision construction.
Historical convex tessellation remains available for existing/native probes.

`engine/physics/jolt-body.js::addRingShellMesh` creates a static MeshShapeSettings
instead of a StaticCompoundShapeSettings. Jolt can identify shared internal mesh
edges. Settings-owned Float3 and IndexedTriangle lists copy values; temporaries
are destroyed after insertion. ShapeResult.Get is borrowed; BodyCreationSettings
and the live body retain shape references. Result/settings are destroyed after
CreateBody, and failure cleanup removes an added body before destroying it.
Separate vertex/triangle lifetime counters supplement existing shell counters.
No final-position snap, duplicate hidden floor or hand-written collision solver.

## Verification

Cursor job orbital-welded-mesh-20261015-54f9b089 completed in116.637s/exit0,
exactly two allowed files/no violations: helper plus topology tests. Coordinator
reviewed/integrated geometry and independently implemented the Jolt adapter.

`node --test tests/ring-shell-mesh.test.mjs tests/jolt-orbital-contact.test.mjs`
PASS7, no skips. Topology checks cover finite/index bounds, welded manifold edges
with opposing orientation, face winding/caps and shared cells at modest/production
radii and1.5e11m translated centers. Real solver checks require shell ownership,
contact callbacks, no fake planet support, finite/bounded local state, grounding,
patch rebuilding/rebasing and destroyed mesh temporary counters.

Same2400mixed-dt travel steps over46.667physical seconds:372.532m ordinary and
372.643m translated,2400/2400grounded in both. Maximum absolute supported gap
3.169mm ordinary/3.247mm translated, unchanged5mm gate; settled1.036mm.
Previously failing travel tests now pass without weakening their assertions.
Selected full suite1092PASS/1SKIP, web build PASS/app4e7dcb5e1a.

Browser/native application and measured memory/performance acceptance remain
OPEN. Native convex-shell implementation has NOT been ported; no feature-parity
claim. Actual WASM contact evidence is not scene-image or long-run heap proof.
Keep this scoped physics candidate separate from water WIP and the outstanding
visual acceptance of orbital rib/glass changes.
