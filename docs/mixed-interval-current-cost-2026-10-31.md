# Mixed Interval Root Cost: Closed

## Decision

Do NOT install this root-loop method in the game or retry it unchanged.
All5052paired roots match, but the uninstrumented component is39.07% SLOWER:
current composed ERP2.071992ms versus candidate2.881598ms. The reduction in
trace samples does not pay for interval construction. No stride/error/reach
parameter churn or host/default work is justified by this result.

This closes the planned successor gates in mixed-relief-segments-2026-10-31.md.
It does not reject all planetary mesh/LOD or hierarchical geometry designs.
The full game/world/native/water/VR goal remains ACTIVE; this is not an Earth
FPS fix. No ordinary renderer/default/native host/public runtime changed.

## Implemented Shared Components

Research source lives in `.air-agents/release-validation/menu-route-96812632/`;
the private checkpoint records canonical paths:

- `engine/terrain/height-range-pack.mjs`: snapshots and validates1..8trees;
  owned Float32 min/max pairs, Uint32 vec4 level records and frozen tree
  descriptors. Level offsets address records; node offsets address pairs.
  Combined typed output is capped at128MiB. Shared storage/accessors reject.
- `shaders/webgpu/height-range-ancestor.mjs`: single common-prefix node lookup,
  strict rectangle/count/dimension/span/buffer-range/height checks. Explicit
  bit checks reject the malformed min=+0/max=-0 ordering like the CPU owner.
  Metadata does not authenticate that a table belongs to the terrain; immutable
  generation ownership remains mandatory. No ordinary binding ABI was added.
- `tools/candidates/mixed-segment-interval-wgsl.mjs`: complete diagnostic GPU
  construction of radial support, fine-parent angular rectangle, point-frame
  coordinate bounds, both ancestor height ranges, smooth edge weights and
  composed field. Uncertain domains return UNKNOWN. Geometric/trig margins
  remain empirical, not continuous portable f32 certificates.
- `tools/candidates/mixed-interval-root.mjs`: isolated clone of the pinned
  canonical root. Every fourth iteration may propose64m when the old step is
  under32m; only a2m-model positive-outside-band interval can advance. Endpoint
  contradictions repair to the old step and count explicitly. This is NOT a
  general trace-validity or continuous-safety repair proof.

`wgsl-module-selector.js` now recognizes the actual `countLeadingZeros`
builtin while rejecting unresolved lookalikes and builtin shadowing. The first
combined staging attempt failed at this selector, before pipeline compilation;
it was not a driver hang. Existing active pass closure tests and assembly pass.
Do not call this a fix for ordinary NVIDIA shader startup.

## Executed Numeric Gates

RTX3060Ti/NVIDIA617.42/Vulkan, one bounded headless process at a time.
Captured actual tile5/frame22 workload SHA256:
`be166a56f1b46fa4d003b3f6104922f18708de519b42d69f59fc8885a7fbaf48`.
These are saved caller inputs, not a new game/frame capture.

1. Ancestor v2:604results,408parent+180point requests from real segment boxes,
   15malformed requests and1signed-zero case. Every result matches CPU expected
   bits, validity and level. GPU zero-range controls discriminate all588real
   requests plus signed zero. Invalid controls intentionally remain unknown.
   The earlier603case gate lacked reversed-zero rejection; v2 supersedes it.
2. Complete interval v2:408GPU-built intervals/6936field witnesses; all valid,
   zero enclosure failures, all6936radial-only controls discriminate, errors0.
   Explicit exponent-mask finite checks precede witness reductions; final
   intervals must be finite/ordered. This fixes a false-pass possibility where
   NaN could evade comparisons. Sampled success is not continuous proof.
3. Current composed-root numeric pair:5052roots BIT-EXACT, no hit/miss changes,
   no repairs, all markers/errors0. Trace queries63618->61649, attempts6995,
   accepted skips1774. Those counters EXCLUDE interval-proof work and are NOT
   a timing improvement. Baseline is the reviewed composed ERP algorithm,
   not the old1025-step algorithm from historical traces.

At2m, the complete interval witness gate has134positive/85useful proposals;
at exploratory0.05m,197positive/138useful. These overlap and cannot be added as
saved queries. Only2m was used in the root/cost candidate. Do not tune0.05m
merely to evade the negative cost gate or treat it as an established error bound.

## Measured Cost

Instrumentation is removed with unique guarded anchors. Two separate pipelines
execute all5052actual global-root queries; both retain the same disclosed extra
resource-presence guard to preserve auto-layout compatibility. Numeric buffers,
owned tables and reference identities match the instrumented gate.

Four warmup plus16retained AB/BA trials, eight dispatches per timed batch,
actual GPU timestamp period1ns:

| Current Composed ERP | Mixed Interval | Change |
| --- | --- | --- |
| 2.071992ms | 2.881598ms | +39.0738% |

All candidate retained batches are slower than every baseline retained batch.
Both separately compiled outputs also match all5052root bits, and both match
the instrumented pair. No fresh numeric or timing retry was used after rejection.
Clocks were not locked; other application contexts were not isolated. This is
an isolated compacted query-kernel cost, not SpecularExpand, scene GPU time,
foreground FPS or browser/native runtime acceptance.

Observed pipeline creation2162.418/9406.326ms is cache-uncontrolled and for these
diagnostic modules, not a controlled cold compile or production startup claim.

## Fidelity Limit And Evidence

Frozen earlier `blend-erp-composition-v1-rows.json` differs from this baseline
in2184root words, one query count; hit/miss differences0, maximum positive-root
distance difference0.1620984m. Cause is UNASSIGNED. Do not assert backend math,
source equivalence or full platform parity as its explanation without evidence.
This limitation does not create a reason to promote a slower candidate.

`tools/analyze-mixed-interval-gpu.mjs` verifies full fixture/code/input hashes,
the numeric-to-cost receipt chain, packed-source identity across gates, all
markers, flags, finite outputs, root bits and the16x8AB/BA timing reduction.
The authoritative summary is `mixed-interval-current-gpu-summary-reviewed.json`
under the regression-isolation evidence directory. Raw reports, receipts and
fixture descriptors are retained; binary inputs regenerate from the capture
and producer, not new downloads or new permanent map data.

Final focused Node run:105PASS/0fail/0skip,1.551s. Includes real DSM, producer,
range ownership, selector, root-transform and receipt-integrity checks.
Assembly validation PASS separately. These are not a full-suite/web-build/native
build or visual acceptance claim. Browser foreground remains unavailable;
no repeated request, native-focus workaround, new server/window or paid Cursor
retry occurred. All CLI/GPU handles are terminal. No deployment was made.
