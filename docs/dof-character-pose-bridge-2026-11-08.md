# Production Character Optical Pose Bridge

## Problem

`engine/character/index.js` owns mutable mesh-local `positions`/`prevPositions`.
Its raster `prevModelMatrix` is not an optical world transform: after per-eye
presentation it can contain an eye-relative model. Transforming the prior skin
with the current root erases real actor movement; using the raster matrix also
adds camera-eye translation. Neither supplies trustworthy optical correspondence.

## Shared Pose Ownership

`engine/character/optical-pose-history.mjs` snapshots current local skin, affine
root model and binary64 render origin in two bounded slots. It builds the shared
original-index `previous-geometry.mjs` packet from the last PRESENTED local skin
and its own root/origin, never from a raster view matrix. Transform association
matches CPU shadow BVH: translation first, followed by three products. Origin
delta is applied in binary64 before the final F32 store. Both poses therefore
use the current render origin. This does not certify shader-side precision for
arbitrarily distant points or bypass origin epochs/reactive support.

Only consecutive committed presentation generations expose valid correspondence. Cold/gap/
reset frames publish current geometry with `previousValid:false`; they must not
be used as valid temporal motion. Ticket commit advances the presented snapshot;
discard does not. Pending/stale/Off/reset tickets reject inappropriate commits.
Lifetime generations never decrease across Off. Topology is copied original
indexed metadata, not a sampled subset, and is stable across re-enable.

Typed-array payload is admitted before enabled allocation. Actual astronaut:
4,291,008 bytes for packet, two local poses, transform scratch, two matrices and
two double origins. This is nominal typed payload, not total JS heap: copied
JS topology metadata remains after Off, and caller-retained old tickets can keep
their borrowed arrays alive. No GPU buffer or upload/fence owner is created by
this CPU helper. The first full packet upload must include topology, followed
by the prefix contract in `previous-geometry.mjs`. GPU packet storage still needs
queue/fence ownership from the rendering bridge.

## Ordinary Character Wiring

`engine/character/index.js` creates no helper in ordinary Off frames. Explicit
`prepareOpticalGeometry({enabled:true})` enables it; the next actual character
update records the origin paired with the updated root model. Snapshot before
that update rejects rather than guess an anchor. `createOpticalGeometrySnapshot`
returns borrowed current geometry and previous packet, with a discard callback;
commit is private to `commitPresentedPose`, not exposed on the production ticket.
While pending, both CPU BVH and GPU-refit input use the same copied current
positions/model. Input animation mutations cannot silently change that snapshot.
Disable/reset invalidate pending state and require a fresh enabled update.

`env/browser/app.js` advances pending optical poses after successful scene
presentation even without a raster character draw. Generated/skipped frames do
not advance them; presentation errors discard the optical ticket before retry or
rethrow. This is host successful-submission sequencing, not asynchronous GPU
validation or proof of scanout. Existing raster behavior remains unchanged Off.

## Verification And Limits

`tests/character-optical-pose-history.test.mjs`:7 CPU controls for demand/budget,
root motion, large-origin rebasing, input mutation, generations and stale tickets,
malformed data and fail-before-publication behavior.
Independent review found that valid previous geometry could hide overflow in
the current transformed pose. The snapshot now checks that current transform
before publishing any packet/slot, with a consecutive-generation regression
checking that failure leaves all published state unchanged.
`tests/character-optical-production-bridge.test.mjs`:4 controls execute actual
production method/host fragments, including poisoned eye-relative raster history,
Off not creating a helper, CPU/GPU inputs using copied state, reset/Off and
ray-owned/no-raster successful versus failed/generated presentation.

`tests/character-optical-full-mesh.test.mjs` imports the actual pinned FBX through
shared importer/skinning. Two distinct animation times use65,691 vertices and
94,800 original triangles. Every previous vertex at every CPU BVH triangle agrees
exactly under rotation/translation; an incorrect current-root control differs
on more than10,000 triangle vertices. All posed vertices match the rebased F64
reference with origins around1e12. The importer fixture includes its declared
base placement; this is full-asset CPU parity, not the complete game update or
an actual optical shader dispatch. No new GPU image/FPS acceptance is claimed.

Broad Node verification passes 4,972 tests with 38 skips and zero failures. Its
first run exposed an outdated host-test source marker after the changed commit
predicate; the recovery test now also checks optical discard on refit retry and
unrelated errors. Final focused verification after the current-pose overflow
guard passes 19/19, including the full FBX and production host/character methods.
Production web build completes in 154.1s. Offline native Cargo check and shared
shader assembly pass; existing Cargo/importer warnings remain. No new shader
math, ordinary optical activation, browser image or native GPU run is claimed.

The ordinary renderer does NOT request optical ownership yet. Module registration,
full-BVH ray-primary bank, GPU previous-packet storage, immutable scene snapshot,
automatic physical demand, reconstructed fallback, final HDR/focus/exposure and
submission wiring remain required. Do not mix this with late raster or claim the
user's bokeh screenshot fixed. Line/world/water/glass/indirect transport and all
original platform/performance/world/game acceptance gates remain open.
