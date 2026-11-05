# Reflected Sky Component Diagnosis

Successor to `specular-stage-checkpoints-2026-11-05.md`. Previous milestone was
PROGRESS: committed/pushed 0d2d826cd and verified actual intermediate records.
This continuation isolates contributions rather than rerunning an unchanged
performance trial. It changes diagnostic replay only, not game WGSL/defaults.

## Actual Experiment

Added explicit `probe-sky-{full,stars,atmosphere,sun,ring} PLAN NEW_DIRECTORY`.
The selector admits exact captured function boundaries/returns, then changes
only getSkyColorInternal's vacuum and atmosphere-enabled return expressions.
`full` is byte-identical. Scene resources, preceding stages, record ABI, tile
schedule and input restoration remain unchanged. Explicit cloudTransport=false
is now required before GPU setup. Frame217 metadata independently confirms it.
All selected shader hashes are recorded; ordinary replay never invokes this.

One sequential owned process ran six modes on Vulkan, then six on DX12/DXC:
full-before, stars, atmosphere, sun, ring, full-after. Two restored repetitions
each, 24 reports total. All commands exited1 because the original zero-tolerance
browser-output gate still applies; this is expected, not quality acceptance.
No new game/window/browser/security state was touched. No FPS measurement.

At the exact worst reflected MISS(448,157), Solar leaf RGB:

| Contribution | Vulkan | DX12 |
| --- | --- | --- |
| Stars after atmosphere attenuation | [0,0,0] | [0.8804903030,0.8093149066,0.6750231981] |
| Atmosphere | [0.4095009863,0.4324381948,0.4763337374] | [0.4095009565,0.4324382544,0.4763337672] |
| Sun/glare | [0,0,0] | [0,0,0] |
| Ring glow | [0,0,0] | [0,0,0] |

Component sum recovers full color exactly in Vulkan. Approximate JavaScript f64
sum residual in DX12 is [0,-5.9604644775e-8,2.9802322388e-8]; this is NOT an
ordered WGSL f32 reconstruction. The dominant discrepancy is the stars
contribution, not the atmosphere integral. Four other rays already differ in
Prepare; this point does not establish their first arithmetic cause.

## Evidence And Acceptance Boundaries

`tools/analyze-specular-sky-components.mjs` requires all twelve unique runs,
distinct repeat IDs0/1, stable repeated raw records/output hashes, exact original
semantic checkpoints AND full output hashes before/after, matching original and
diagnostic shader identities across backends, complete original plan inventory,
unchanged pre-Solar color and every non-color semantic word in ALL stages.
All those checks pass on actual saved data, including the MISS flags/ray.
No semantic controls were inferred from surviving records or matching zeros.

Compact raw records (586207 bytes) are tracked in
`docs/evidence/specular-sky-20261105-records.json`. Full per-pixel mismatch detail
lists are omitted; original report SHA-256 values are retained. These records
are sufficient to reproduce this checkpoint analysis, NOT to reconstruct every
modified output image. Original 433MB capture and full local reports stay local.
Derived result: `docs/evidence/specular-sky-20261105-analysis.json`.

```text
node tools/analyze-specular-sky-components.mjs docs/evidence/specular-sky-20261105-records.json NEW_OUTPUT
```

Read-only Hypatia review caught repeat identity, original-checkpoint recovery,
cloud admission and f64 residual labeling gaps; all addressed. Final review found
no remaining actionable issue in those fixes. Actual GPU runs preceded only the
added cloud admission guard, not a shader-selector change; capture bank was false.
Rust40 tests pass. Focused Node13 tests pass. Full Node suite3449 total,
3394 passed,55 skipped,zero failures,75743.1345ms. Latest inline-manifest CLI
loading was additionally exercised against the tracked compact evidence.
Cursor executor breaker remains, no paid retries or fabricated delegation.

Return selection can change dead-code elimination and arithmetic context. Thus
this is strong component localization, NOT yet proof that starHash alone is the
cause. Next corroborate the stars dependency with full-sum-preserving observation
or a narrowly controlled deterministic hash candidate, retaining original controls.
The current starHash uses fract(sin(dot(...))*43758...). Floating-point builtin
accuracy is governed by the [WGSL specification](https://www.w3.org/TR/WGSL/#floating-point-accuracy);
do not assume transcendental-based hashing produces identical cells on backends.

No production visual/FPS fix or public deployment is claimed. Native/browser
exactness still fails; Earth GPU/startup and all full-goal gates remain open.
