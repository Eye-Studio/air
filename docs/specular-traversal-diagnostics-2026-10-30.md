# Specular Traversal Attribution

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
