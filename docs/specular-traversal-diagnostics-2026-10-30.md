# Specular Traversal Attribution

## Spatial Follow-Up

summarizeSpecularSpatialTraversal reads the SAME captured rgba16float pixels
and adds rectangular8x4/4x8/8x8 logical lockstep models. It sums rectangle maxima,
allocated-lane steps, exhausted groups and512+-step tail allocation. These are
NOT measured cycles, actual subgroup mapping, or a portable GPU speedup bound.
No WGSL, binding, root limit or rendering option changes. Two tests distinguish
horizontal/vertical sparse tails and reject malformed/edge-padded captures;
updated harness test requires the new report.

Actual same fixed-scene capture:788x559,23782eligible,549348iterations,20budget
exhaustions. Existing aggregate counts match all three earlier captures exactly.
Logical8x4:839active groups,98778sum of maxima,3,160,896allocated lane-steps,
1,652,896in512+ groups, useful fraction0.173795. Logical4x8 is WORSE:
3,428,576lane-steps/useful0.160226;8x8 gives5,087,040/useful0.107990.
Do NOT launch an unchanged transpose experiment based on these data or claim
17% actual device utilization. Subgroup width/order and non-loop work differ.
The next justified question is bounded resumable traversal plus work compaction,
preserving the canonical roots/retries/1024 budget and explicit shared resources.

Evidence in coordinator ROOT docs/evidence/planet-regression-isolation-2026-10-30/
specular-spatial-v1-{report,compile-log,errors}.json and.jpg. Errors empty.
Compile log reports glassPrepare88.965s/glassSolarLighting107.599s/
specularSolarLighting99.872s; NOT controlled cold-cache measurements. Source
audit confirms finalizeStageGraph ALREADY prunes unreachable functions, so
another duplicate function-pruning implementation is not justified. A new
document does not reuse the old document's device cache, and disk persistence
was not established. No Chrome cache-disable flags were present in process args.
Full source suite2481PASS/0FAIL/1skip,2482total55.401s with actualNaga.

Source scope: isolated branch codex/specular-field-cost-20261030. The new
readback API and tooling are not ordinary main/runtime feature admission.

## Actual GPU Result

Fixed planet-shadows view, local b4413a60 renderer (same production rendering
source as bc7877c9), complete atmosphere/glass/specular ready, errors[]. Three
independent captures, including a new scene lease, returned identical counts:

- Full mono target788x559:440492pixels;23782eligible reflected rays.
- 6165 reflected hits belong to the gravity body.
- 549348 global-relief loop iterations; mean23.0993188 per eligible ray.
- Only20queries exhausted their budget; maximum1024iterations.
- Eligible bins:0=12,1..7=7670,8..31=12996,32..127=2562,
  128..511=456,512..1023=66,1024=20.

20/23782 is about0.084% of eligible rays. This is not a timing share: SIMD
divergence and per-step cost differ. Do not cut the geometry budget or infer
a linear FPS gain from the counts. The earlier uninstrumented stage profile
measured Expand18.678ms; the diagnostic's own timings are NOT that baseline.

Evidence in coordinator docs/evidence/planet-regression-isolation-2026-10-30:
specular-traversal-v1-{report,repeat-report,reentry-report}.json, image, errors
and session log. Counter RGB intentionally replaces radiance; it is not a
visual-quality witness. CPU frameAtReadback is not a GPU frame timestamp/id.

## Method And Ownership

`tools/candidates/specular-traversal-diagnostics.mjs` transforms only dry global
Specular Expand and Compose. Original geometry/loop conditions stay unchanged.
Invocation-private u32 counters increment at loop entry; exhaustion is set only
after true loop fallthrough. Reserved compact-pixel pad@12 packs steps+2048flag.
Compose writes R=steps/1024,G=exhaustion,B=0inactive/1eligible/3eligible-body;
original alpha is retained. Values are exactly representable in RGBA16F.
Inactive records never read stale leaves. No new pass/storage binding/record ABI.

`rhi/webgpu-frame-targets.js` has an opt-in getFxTempReadbackTexture getter.
Its target already had COPY_SRC for existing transfers: no texture allocation
or usage changes. Readback readiness is retired on resize/disposal. This getter
is private candidate work, NOT part of the currently deployed app bundle.

`tools/candidates/read-fx-diagnostics.mjs` copies only on explicit request,
256-byte row pitch,<=32MiB, validation scope, timeout/abort/generation checks,
detached CPU words and staging cleanup. It is not called by frame scheduling.
The loopback /ground harness loads the same updated target factory as a test
overlay, requires a full mono Specular frame, and rejects missing/zero counters.
Global input field values remain fixed; instrumentation can still perturb
compiler decisions, so this is an instrumented-work attribution observation.

## Checks And Reproduction

Initial full source suite2468PASS/0FAIL/1skip,2469total,53.827s with Naga.
Focused18tests cover the transform, actual two WGSL modules, half decoding,
budget fallthrough, target lifetimes and readback failures. Four additional
harness tests cover readiness/mono/feature guards and fixed scene restoration.
No native GPU or performance improvement is claimed.

Run node tools/stage-specular-traversal-qa.mjs with the existing served dist
directory; it stages bounded files without replacing ordinary bundles/build-info.
Open /ground/specular-traversal-runtime.html?qa=planet-shadows&framePerf=1&gpuPassPerf=1
on the existing trusted local HTTPS server. Wait for full readiness and use
Capture traversal counters. Never add gpuBurst to this diagnostic.

Actual menu reentry preserved the fixed camera/date and device1, advancing
lease1->lease2; the reentry capture matched every statistic. This validates
this diagnostic host's document-owned reuse, not persistent disk caches.

## Next Action

Inspect cost within a traversal step rather than guessing at the iteration cap.
The canonical field currently samples parent relief before the point layer,
even when the point layer has full weight. The separate point-core candidate
tests this path; no optimization has been promoted from these counters.
