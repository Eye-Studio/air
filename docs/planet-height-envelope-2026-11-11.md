# Shared Height-Envelope Foundation

## Implementation

`engine/world/height-envelope.mjs` builds an immutable min/max pyramid from an
owned copy of finite Float32 texels. Arbitrary/odd dimensions reduce by2x2 until
one root. Integer half-open rectangle queries union covered nodes instead of
scanning every texel. X wrapping and Y edge extension are explicit; bilinear
callers must include every contributing neighbor. No arrays escape the owner.

`composeHeightEnvelope` bounds the reference expression
P+a(A-P)+b(C-P) at all32 multilinear interval corners. This includes A+C-P;
naive convex min/max of three fields is unsafe. Tight a/b intervals preserve
known inactive contributions. F64 compensated sums and outward F32 endpoint
rounding prevent ordinary endpoint truncation; finite overflow rejects.

`engine/world/planet-height-envelope.mjs` applies those owners to a packed
base/single-fine parent, actor point grid and camera point grid. It includes
polar endpoint heights when the requested parent rectangle crosses a pole and
composes parent fine-blend, actor weight, camera weight and actor moat mask.
Every present field defaults to the full weight interval; omitted active
rectangles reject rather than silently switching detail off. Explicit certified
zero weight is required to omit a present contribution.

Supported packet topology is v1 base/single-fine, or v3/v4 with v1 parents.
Standalone and embedded v2 dual-fine parents reject until modeled. Fine grids,
descriptors and point data must be ordered, non-overlapping and exactly consume
the packet. Frame metadata is frozen. This is NOT a replacement for existing
shader packet admission: caller must independently validate the source packet.

## Verification

`node --test tests/height-envelope.test.mjs tests/planet-height-envelope.test.mjs`
covers seeded brute-force rectangle oracles, periodic seams/multiple wraps,
pole extension, odd and degenerate dimensions, caller mutation, large covered
node queries, weight corners/interiors, cancellation, outward endpoints,
overflow and unsupported packet forms.

The actual retained v4 field from archivea1f9e060 builds all four grids
(parent2160x1080, fine602x602, actor/camera513x513). Sixteen independent local
rectangle sets check32 composition corners against direct texel extrema. This
is CPU source/data acceptance, not a geographic ray test or a GPU benchmark.

Independent review found two admission defects before integration: v1 fine
was initially omitted, and v2 dual-fine was initially accepted without its
second branch. Fixed by modeling v1 fine and explicitly rejecting v2 ancestry;
tests preserve those cases. No production source/default changed.

## Open Gates

The owner advertises gpuCertified=false. These are reference-algebra envelopes,
NOT bounds on every rounded WGSL evaluation. Counterexample: P=2^-13,A=8192,
C=-8192,a=b=1 has exact height -2^-13; per-operation F32 camera subtraction
followed by addition can yield0. Outward rounding of the final reference alone
does not cover that intermediate error. An explicit arithmetic error enclosure
must be added before GPU ray pruning.

Caller-supplied texel rectangles and weight intervals also still need a
geographic/ray-domain certificate, including wrap/polar/support transitions.
Next connect conservative segment domains, WGSL-rounding enclosure and GPU
hierarchy traversal to the273actual-ray replay. Add positive-hit and boundary
controls plus completed first-root/miss reference. Only then run actual full
frames and cost gates. Do not lower iteration caps or reuse unfinished misses
as a correctness oracle. This foundation does not itself fix ordinary FPS.
