# Optical Support Scan Fusion

## Runtime Change

`engine/render/optical-scene-support.mjs` now fuses current/prior vertex
finiteness, current-world transformation, exact F32 word comparison and both
AABB accumulations into one traversal. It uses three scratch F32 values rather
than an entire current-world array. At65,691 vertices this removes788,280 bytes
of temporary typed-array payload per call (not total process allocation).

Translation remains FIRST, followed by the same Float32 store. Exact word
comparison retains signed-zero distinctions and catches pose changes inside
unchanged bounds. Min/max update order per coordinate is unchanged.
Shape checks are separate from the fused current-position finiteness checks;
other packed arrays still use full shape/finiteness validation.

The previous packet is STILL cloned and its complete header, reserved words,
every topology index and topology hash are validated on every call. Public
typed arrays, identity, generations and matching bounds are NOT treated as an
immutable attestation. Shared buffers still reject. No geometry, emitter,
receiver, aperture, shader, history rule or feature toggle was reduced.

## CPU Evidence

`tests/optical-support-fusion.test.mjs` imports the SHA-authenticated historical
support implementation from the committed moving-Lab receipt, redirecting
only its ABI import. Six tests compare complete outputs/rejection on180
randomized posed meshes, transformations/cancellation, signed zero, subnormals,
mutable-packet changes, malformed headers/hash/indices and shared buffers.

`tools/benchmark-optical-support.mjs` replays actual authored Lab frame31->32
geometry (65,691 vertices/94,800 triangles). A/B/A runs64 calls per phase after16
paired warmups; exact result comparisons occur outside timed intervals. The
fixed-fixture snapshot medians are8.2728 /5.3355 /7.9918ms. Average baseline
8.1323ms gives34.391% improvement (2.7968ms), baseline drift3.455%.
The explicit admission requires <=10% baseline drift and >5% improvement.

`optical-support-fusion-cpu-20261108` retains raw timings and exact before/after/
tool source plus the authenticated input index hash. Receipt tests recompute
the medians/drift/gain and authenticate the source linkage. **This admits only
this CPU component**, not total producer cost, GPU work or game FPS.

## GPU Regression

Two serialized guarded D3D12 runs qualify the final source:

- `optical-support-fusion-default-20261108`:64 static point-default frames,
  unchanged image/readback bytes and current source pins.
- `optical-support-fusion-lab-20261108`:64 actual full Lab root/pose/camera
  frames, with raw GPU timestamps and the existing624-pass frame32 profile.
  All30 captured scene/focus/resolved/BVH/uniform/PNG artifacts match the
  original uninstrumented moving-Lab control exactly. Independent tests
  recompute full indexed geometry and timing payloads, rather than trusting
  a report's equality counters. No GPU errors; owned resources retire to zero.

The old immutable artifacts remain shared; new archives store only changed
receipts/source/timing bytes. The new GPU median16.646ms is NOT a GPU speedup
claim: GPU code is unchanged and this is not a controlled GPU A/B/A. New warm
CPU pose/plan phases observe8.255/7.745/7.453ms, but only the fixed-fixture
component benchmark above has controlled speed admission. Initial cold phase
is17.855ms and must not be hidden. These figures exclude ordinary app work.

## Remaining Gates

Full Node suite:5,096 pass/38 skip/zero failures. Shared production shader
assembly and offline Cargo check pass (existing58 warnings). Cargo ran only
after Node tests completed, preserving generated-source isolation.
Web build passed in213.1s. Trusted localhost HTTPS serves the matching page and
exact app.609f02f1b3.js/character.626c48133f.js bundle bytes through the existing
PID5772/port4173 server. No new browser window or visible terminal was opened.
HTTP delivery is not ordinary browser image/console/frame-time acceptance.

The physical path STILL fails moving-image quality (grain) and the10ms GPU
budget. It is localhost opt-in only and not promoted. Next address measured
GPU reflection/lighting work and moving-sample reconstruction; do not weaken
validation or assume the missing pose/BVH/app cost is solved. A shared private
snapshot for CPU/GPU consumers may remove further duplication, but needs an
opaque single-use staging contract; no hash/identity/generation shortcut.
All ordinary browser, world/water/native/XR and original full-goal gates remain
open. Browser Use is unavailable; no ordinary Chrome image/FPS acceptance.
