# Native progressive startup checkpoint

## Implementation Boundary

This change lives in the primary working tree, not the published web release.
It extends the target-allocation prerequisite described in
`native-target-readiness-2026-10-16.md`; it does not replace shared WGSL.

- `native/src/gfx/pro.rs`: `new_progressive` publishes cloned pipeline handles
  after complete direct, glass and specular families. The mandatory base is
  trace, resolve, output, outputDof, focusMetadata, indirect, atmosphere,
  directPrepare, directLighting and directCompose.
- Pending complete optional families preserve HDR data using exact attachment
  copies: glass 4->8, specular 8->9, glossy 9->8. Partially compiled families
  never execute. Copies reuse existing RGBA16Float textures with transfer usage;
  there are no replacement low-quality shaders or additional image allocations.
- `native/src/gfx/ray_init.rs`: partial results keep the receiver alive; decoded
  textures transfer once. Only the final result marks compilation done. Failure
  after a usable base remains an error, preserving that base, not false success.
- `native/src/gfx/renderer.rs`: target allocation occurs once, each publication
  replaces handles and invalidates color history. Failed partial initialization
  can retry on an explicit scene entry; running workers remain deduplicated.
- `native/src/main.rs`: ordinary gameplay permits progressive publication;
  motion diagnostics and scene-smoke captures still require the complete graph.
  Retry admission precedes the existing usable-graph fast path.
- `native/src/ui/mod.rs`: the same scrollable checklist remains available during
  gameplay while compilation is pending or failed; completed durations remain.

All 22 native pipelines still eventually compile. This is not scene-demand
compilation, cancellation of an in-flight driver call, or native/web parity.

## Reproducible Evidence

```powershell
./native/tools/run-jolt-probe.ps1 -NativeTestFilter '::'
./native/tools/run-jolt-probe.ps1 -BuildAppDebugOnly
```

Final full default-Jolt unit suite: 182 passed, 5 ignored, zero failed, zero
filtered; 24.85 seconds. Local log:
`.air-agents/native-progressive-final-unit-20261016.log`.
The adapter-only runner separately passed 9 real-Jolt adapter tests; it is not
the full native application unit suite.

`native/src/gfx/pro_progressive_tests.rs` exercises the production attachment
copy helper on actual Vulkan and DX12, with distinct poisoned half-float data
and exact four-pixel readback. Both omitted-copy negative controls fail at the
numeric pixel assertion. This proves routing, not real optical image parity.
Protocol tests cover partial/final messages, post-base errors, disconnects and
explicit retry without concurrent duplicate workers. Base readiness rejects
each missing mandatory stage.

Built executable SHA-256:
`2E21080AED2D45AFED6384D28331C9F62A4DE0232B00DF0CEE5E521373E1FA9F`.

Primary source Git blob identities at verification:

| Source | Blob |
| --- | --- |
| gfx/pro.rs | 657175640f3ab8e55e6fa0a0e7a572afad3964c9 |
| gfx/ray_init.rs | f8496eab4cef7d5facdc000c630b71b6bb48abc4 |
| gfx/renderer.rs | b4c645c6356df0a4741adb9170bcbee6fbd2d3ab |
| main.rs | 2f520309094c3d8e9114e20ff561c1a40411ca7a |
| ui/mod.rs | 67bade67efd1fe42565233fca08012bd349a812a |
| gfx/pro_progressive_tests.rs | 8aa533c80666817515360f9d660e8a070e7f1795 |

## Actual Window Observation

Computer Use first confirmed only Chrome GROUND was open, with no native
window/process. Launched the newly built executable once. Returned native
window 330178, Vulkan, NVIDIA GeForce RTX 3060 Ti; opened Orbit from its actual
GROUND menu. Loading remained responsive; an observation at 27 seconds showed
0/0, preparing assets (the center label misleadingly still says shader compile).
The next observation showed a rendered orbit scene: astronaut, ribs, stars and
atmosphere. Checklist was already gone. No intermediate partial-ready frame
was captured, so this run does NOT prove a cold first-frame improvement or
ongoing checklist behavior. Do not infer cold compilation from a warm cache.

The visible native HUD repeatedly reports about 5 FPS at a 3440x1440 window.
This FAILS the intended playable performance gate; it is a presentation counter,
not per-pass GPU timing. Do not infer that the progressive copies caused it.
Settings were opened for inspection, not reduced: Jolt ready, third person,
FOV 120, auto ISO/focus, handheld camera, temporal blend 50%, motion blur 35%.
Internal render resolution and whole-frame CPU/GPU attribution remain unmeasured.

## Next Acceptance Work

Capture matched per-owner CPU/GPU timing before optimizing this 5-FPS scene;
verify effective resolution and expensive optional-family dispatch admission.
Then verify the first partial publication and subsequent family activation on
a controlled cold-cache run without discarding the user's normal cache.
Retain visual and physics checks for orbital floor placement, distant ribs,
refraction and moving rings. M4 and public release gates remain open. No website
deployment is justified by these unit tests or the current slow scene.
