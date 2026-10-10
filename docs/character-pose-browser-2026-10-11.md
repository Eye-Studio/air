# Browser GPU Pose Producer Acceptance

Selected checkout only, optional owner NOT wired to gameplay. This checkpoint
closes actual browser compilation/dispatch/reuse of the producer, not the full
consumer graph, visible astronaut rendering, native parity, M4 or FPS acceptance.

## Method And Sources

- `qa/character-pose-owner.html` and `.mjs`: real browser UI-triggered WebGPU.
- `rhi/character-pose-pass.mjs`: exact production optional JS owner, no substitute.
- `shaders/compute/character-skinning.wgsl` and `character-support.wgsl`: actual
  shared kernels, compiled using async pipelines and checked compiler messages.
- `tools/character-pose-chain-fixture.mjs`: independent production CPU expectations
  for authored FBX poses. Repacking to owned packets is tested byte-exact for
  static/bones/uniform geometry; only private epochs intentionally differ.
- QA-only readback after all GPU passes; expected posed data is NEVER uploaded.
  This is not a proposal for recurring production readback.

Existing IAB browser2/tab19 reused (no duplicate tab). Source served only on
127.0.0.1:4190. Adapter reports vendor=nvidia/architecture=ampere, device and
description empty; do not infer a driver/backend from these browser fields.
The machine's separate Vulkan probe does not establish this browser backend.
Each button creates/disposes a separate diagnostic GPU device. Reusing a browser
tab is not evidence of reusing the game's device or completing its frame graph.

## Actual Results

Small65-vertex/two-group chain, held prior pose while encoding next, old-pose
rejection when skin is omitted, failed status when finalize is omitted, recovery,
static eviction/reload and129-vertex slot growth: PASS. End resources
owned/live/staticResident/pending=0, failure=null, run-local errors=[].

Full65,691-vertex FBX cases each produce525528 pose words and4132 support words:

| Pose | Maximum absolute pose error | Maximum absolute support error |
| --- | --- | --- |
| idle | 7.152557373046875e-7 | 5.200474610944639e-7 |
| running | 7.152557373046875e-7 | 5.069330049067844e-7 |
| jumping | 7.152557373046875e-7 | 4.76837158203125e-7 |

All PASS against the independent CPU oracle at absolute tolerance2e-6, complete
payload lengths checked, all finite. No GPU errors in successful runs; complete
owner disposal reports zero ownership. No GPU timing/FPS recorded by this page.

First small QA run failed because the test incorrectly expected downward foot
snapping. The real algorithm only resolves penetration upward. Corrected initial
actor height to -2, retained the algorithm, added a fixture invariant test.
That historical console error remains in tab logs (2026-10-10T21:09:09.862Z),
not a current GPU validation error. Do not erase it or call the entire log empty.

## Independent Review And Corrections

Cursor pose-owner-review-20261011-8b578929 completed140.713s/exit0, no edits or
scope violations. It identified non-atomic slot growth and unbounded static
residency. Coordinator now allocates a complete replacement set before publishing
slot fields and limits resident static packets (`maxStaticPackets=8`, range1..256).
Residency exhaustion rejects BEFORE claiming an encoder; explicit `retireStatic`
permits recovery. GC of a packet does NOT free a queued GPU resource: keep asset
packet identities stable and retire them explicitly. The count is a resident-asset
bound, not a byte-budget promise; allocation sizes remain adapter-limited.

Review also called fail-closed encode behavior a defect. After any claimed encode
failure it is intentional: discard the encoder and dispose/recreate the owner;
do not continue with unknown recorded commands/writes. Injected partial-allocation
failure test confirms all successful allocations stay owned until safe disposal.
No paid retry. Full host suite1056PASS/3GPU skips/0 failures (1059 total).

## Reproduction

Create `.air-agents/evidence/character-pose-browser-20261011/`, then generate
fresh files with the following commands (generator refuses overwriting evidence):

```text
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-pose-browser-20261011/authored-idle.json authored-idle
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-pose-browser-20261011/authored-running.json authored-running
node tools/character-pose-chain-fixture.mjs .air-agents/evidence/character-pose-browser-20261011/authored-jumping.json authored-jumping
node tools/static-server.mjs . 4190 127.0.0.1
```

Reuse the existing intended application tab at
`http://127.0.0.1:4190/qa/character-pose-owner.html`; run BOTH buttons, inspect
results and console, then return it to the application. Loopback HTTP is a local
secure-context diagnostic only, not a public/LAN HTTPS deployment change.

## Open Gates

Complete same-frame consumers and GPU admission/PRESENTED history remain open:
`docs/character-gpu-pose-consumers-2026-10-10.md`. Raster remap/previous pose,
BVH/reflection prefix, headlamp exposure/lens and full shader admission must agree.
No defaults enabled or deployment from this checkpoint; measure matched ordinary
RTX/M4 gameplay after consumer integration, preserving actual mesh/optics/AA.
