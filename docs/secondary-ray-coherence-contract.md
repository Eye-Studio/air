# Software Secondary-Ray Ordering: Closed Cost Gate

Successor docs/secondary-coherence-2026-11-04.md completed the exact policy:
actual root-component cost +33.92% despite bit-exact outputs and lower warp-query
proxy. CLOSED; the preparation/NEXT text below is historical, not a pending trial.
No tuning or unchanged replay; no runtime/default promotion.

This is an OFFLINE research preparation, not renderer integration, hardware
SER, a GPU sort implementation or a performance result. Do not change bucket
keys repeatedly to search for a favorable run. No runtime/default changes.

`tools/secondary-ray-order.mjs::orderSecondaryRays` snapshots exact Uint8Array
32-byte records (origin vec4f then direction vec4f). It uses only input geometry,
never measured root iterations, hit results or an oracle. Stable key = eight
equal radial-cosine buckets on [-1,1] times four sphere-span buckets with fixed
100/1000/10000m boundaries. Original-index tie break. Scaled quadratic arithmetic
handles large/small finite inputs; it does NOT certify an intersection.
Only execution order changes: all eight words of each record remain untouched.
`newToOriginal`, `originalToNew`, original-indexed keys, histogram and ordered
bytes are independent owned snapshots; byte preservation and bijection required.
Current helper requires positive cameraHeight/radius. Invalid/below-surface/
unknown geometry must reject or retain original ordering, not invent a key.

Nine focused tests pass, including513record byte preservation/inverse/stability,
bucket boundaries, subnormal/large rays, no aliasing, invalid strides/NaNs/shared
storage/degenerate geometry. One bounded independent performance worker authored
only this helper and its test; coordinator reviewed and reran9/9. Worker CLOSED.

Actual frame75 CPU preparation used uniforms SHAe081e2ef... and rays SHAd7d0a937...
from the existing5052ray capture. Header offsets verified against current
ray-header.js FrameUniforms: camPos4..6, bodyCenter56..58, height59, radius89.
Camera[0,0,0], body[-13,-2489498,-5864851], height348.3086242676m, R6371000m.
Exact32bucket histogram:

```text
0,0,0,1066,0,0,0,1111,0,0,0,1101,20,0,1,649,
406,0,0,0,222,0,0,0,221,0,0,0,255,0,0,0
```

Ordered bytes SHA`0f1ebdffeaf9113b727a57db480d65e3232f9f8de7b54c2d2be02e17a21b84a0`.
Little-endian newToOriginal words SHA
`8d53da8054d3da8cc596e050b3f8c697ccf151a8f95b23a84624e65a2cfe626f`.
This CPU preparation is NOT a GPU execution or timing gate.

## Next GPU Value Gate

Use the CURRENT unmodified canonical root, same5052rays/current owned packet,
uniform/source hashes. No scalar-context candidate. Undo permutation before
comparing every distance/residual/weight/altitude word and per-ray query count.
No ray drops, inverse-map aliasing, changed packet, source approximation, new
root math or timed oracle. Numeric equality BEFORE timing is mandatory.

Predeclare >=15% root-component improvement to justify a runtime scheduling
prototype. Alternating AB/BA batches, individually poisoned/validated output for
EVERY timed dispatch, batch>=2ms; report all durations, not selected best runs.
Source may be identical apart from output identity; record this explicitly.
If the fixed policy fails, close it without key/bucket/threshold retuning.

Even a component PASS is not full transport/FPS/default acceptance: actual GPU
bin, scan, gather, dispatch, inverse scatter, memory, cancellation and per-eye/
source ownership must pay for themselves in a matched whole-frame gate.
Closed body-query fission and Direct-sky splits do not provide these costs.
No new ordinary cold scene build is justified without this first value gate.
