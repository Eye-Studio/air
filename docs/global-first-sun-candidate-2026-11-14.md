# Global-First Boolean Sun Candidate

OFF research transform: `tools/research/global-first-sun.mjs`. No runtime,
shader-factory, native or browser registration. No GPU pipeline/dispatch ran.

Canonical opticalDepthToSun consumes only whether the body-query distance is
positive. Its current distance query first evaluates the actual global relief
or canonical sphere fallback, including root footprint masks. It then always
queries local terrain to find the nearest distance. Once an admitted first root
is positive, a local root above the positive minimum can only replace it with
another positive distance. Boolean occlusion is already established.

The candidate copies that exact query, inserts an early return ONLY after its
existing root/mask block, and redirects ONLY opticalDepthToSun to read its .t.
If no admitted positive root exists, the original local tail runs without
recomputing global relief. Original nearest callers, fields, marching caps,
biases, quadrature and solar/view extinction remain unchanged. The returned
nearest distance/normal are NOT generally equivalent; no other consumer may
borrow this helper. Finite canonical rays and immutable scene data are required.

Four source contracts are authenticated with unique declarations/exact ranges/
SHA256: distance body, optical caller, positive terrainExplicitRayMinT and the
intersectGravityBody forwarding wrapper. Drift, duplicate/forged ranges and
reapplication reject. This is not a sphere-envelope approximation or removal of
terrain. It differs from the cost-rejected terrain-first query, which reversed
query order to skip global work on local hits; that rejection remains intact.

Four CPU tests pass. Actual generated point-pair WGSL functions are preserved
except the named call and appended clone. A limited WGSL-body-to-JS execution
test enumerates28800 mocked root/mask/local combinations, preserving Boolean
answers and prefix query counts and verifying conditional local elimination.
The root queries are mocked: this is control-flow evidence, NOT actual planetary
intersections, F32 GPU equivalence, Naga compilation, whole-frame quality or FPS.

The full selected atmosphereMain module now passes the existing Naga validator
(CPU only, no GPU device), with zero skipped tests. This is not GPU equivalence.

Next gates: actual canonical/candidate query outputs and
local-skip incidence on real rays, then full-frame HDR/image/moving-world cost
and startup impact. It cannot save expensive GLOBAL misses. A cloned query may
increase compiler work; reject if savings do not offset this. Do not widen old
gates, run equivalent rejected terrain-first experiments or enable by default.
