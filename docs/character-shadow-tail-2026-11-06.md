# Character Shadow Fallback Closure Probe

## Predeclared Scope And Gates

Source inspection finds characterShadowBlocked performs the negative mesh-tag
test, then calls characterShadowHitDistance for the other branch. That function
repeats the same immutable uniform tag test, exposing a statically redundant
closest-BVH closure under the already-excluded mesh branch. This probe extracts
only the unchanged capsule/fallback tail into characterShadowFallbackDistance.
Both public wrappers retain their existing mesh comparison and traversal modes;
Blocked calls the tail directly on the non-mesh branch. No change to geometry,
shadow silhouette, arithmetic, scene resources, ABI or passes is intended.

This is distinct from sky/visibility stage splitting, header memoization,
cooperative atmosphere and camera-context reuse. No new pass/cache/approximation.

Before any candidate hardware timing: require at least 20% shorter observed
Dawn D3D12 Solar pipeline creation against BOTH same-package/source-baseline
controls surrounding the one candidate. No cache clearing/unsafe toggles.
Large variance still forbids a universal/cold-cache/browser compile claim.
If the compiler gate fails, close this candidate without spelling/flag sweeps.
If it passes, require native output identity on Vulkan and DX12 plus at most
5% warmed whole-component median regression against both Vulkan controls
(20 draws,16 reheats,first4 excluded), and exact-source/call-branch tests before
ordinary integration. Existing strict browser-difference failures stay visible.
Actual browser image/startup/FPS acceptance remains a separate open gate.

## Result: Not Admitted

Same isolated webgpu0.6.2 binaries/Node/backend/device/required limits and
watchdog as docs/dawn-node-compile-2026-11-06.md. Source/pipeline inputs retain
provenance before compilation. Both terminate exit0, no diagnostics, validation,
uncaptured/device-loss errors or resource-cap hit.

| Arm | Solar pipeline ms | Total process s |
| --- | ---: | ---: |
| Published baseline before | 24307.1321 | 24.8447 |
| Tail extraction | 38565.3355 | 50.6701 |

Candidate cannot pass the predeclared20% improvement against the first control,
irrespective of the second. Stop here: no unnecessary after-control, native
matrix, renderer integration, follow-up spelling/flag variant or deployment.
Uncontrolled cache/ambient state forbids calling this a causal slowdown; it
does not demonstrate a useful improvement. No image/FPS result was produced.

Candidate capture SHA-256:
`c22bd476725e787a7e47814c403188d3833a4ca9c7d7149d5a50fb797388cb6a`.
Candidate Solar WGSL SHA-256:
`f02e5911d6f34e6b8943ff7202dc0a17fcea5e46c5e7bf3830ae7dd95e77504f`.
Baseline Solar: `31c5ef501037f8d16059cd4586aaf2e2da3c90770fd9619f893aa6c794e1c3f7`.
Only Lighting/Solar source changes in the QA capture; other stages, metadata,
resource payload, tile schedule and layouts stay unchanged. Query arithmetic,
mesh comparisons and traversal modes remain byte-identical.

Tools-only implementation: tools/character-shadow-tail-capture.mjs. Tests:
tests/character-shadow-tail-capture.test.mjs. Raw hardware receipts:
docs/evidence/character-shadow-tail-20261106/. The failed cost gate is not waived
by source-equivalence tests. Full original goal and expensive Dawn compilation
remain open; public d582807f is unchanged.

Combined source/adapter/watchdog tests20/20PASS. Capture-absent simulation:
4PASS/4explicitoptional skips/0FAIL; unit source/branch/framing tests still run
from the actual shared character factory without ignored capture dependencies.
The640 mocked wrapper branches include tag threshold/NaN and return boundaries;
tail/query byte identity is separate from that mock. One scoped Codex worker
implemented the tools/tests, coordinator reviewed and ran hardware gates; worker
closed. No paid Cursor retry. No new shader compilers/defaults or render settings.
