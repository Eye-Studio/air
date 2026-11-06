# Shared Body Query Stage Prototype

Follow-up: docs/body-query-runtime-2026-11-06.md adds a bounded buffer owner
and actual selected-ray execution/negative controls. Ordinary graph/image/cost
gates below are still open; compile-only statements describe this initial stage.

## Implemented Boundary

`shaders/webgpu/body-query-stage.mjs` generates an explicit independent compute
stage for an array of ray/body intersections. It takes the current immutable
scene's canonical WGSL and layouts, selects the real intersectGravityBody
dependency closure, and adds one64-lane entry with ONE static root callsite.
It does not copy/reimplement terrain math, change iteration/precision/header
checks, approximate the planet, or introduce a separate native shader source.
The actual selected root function remains byte-identical to the input.

Ordinary scene graphs, browser/native dispatch and defaults do NOT use this
prototype. It is not a faster Solar implementation, a complete wavefront
renderer, a finished resource owner, or a scene FPS/startup fix.

| ABI item | Contract |
| --- | --- |
| Request |32bytes: origin vec3f at0, direction vec3f at16 |
| Result |4byte f32 intersection distance |
| New group |3:binding0 read-only requests, binding1 storage results |
| Workgroup |64x1x1; tail bounds check against BOTH buffer lengths |
| Coordinates |same render-relative immutable scene snapshot as original root |
| Host helper |bodyQueryDispatch validates count/device group bound and byte sizes |

Zero queries produce zero workgroups/zero logical bytes, not a zero-sized buffer
allocation. Future owners must skip submission/allocation in that case. Default
65535group bound permits at most4194240queries; a real host must additionally
admit storage sizes and scratch lifetime. Requires tiled admission: do not allocate
all planet/frame/atmosphere queries unboundedly. A hypothetical65536pixel tile
with14queries/pixel would need31.5MiB for request/results alone; this is arithmetic,
NOT an allocation actually measured or accepted for the final graph.

The current selector prunes functions but retains globals. This factory additionally
removes only unused bound resource declarations using masked syntax/identifier
references, checks every binding declaration is understood, preserves the exact
original descriptors of retained resources, and adds two explicit new descriptors.
Conservative identifier retention can keep a shadowed-name false positive; it
must never remove a referenced resource. Unknown syntax/layouts/collisions reject.

## Actual Compiler Evidence

Published Solar base source31c5ef501037f8d16059cd4586aaf2e2da3c90770fd9619f893aa6c794e1c3f7.
The initial function-only module kept transport globals and requested10storage
buffers/7storage textures/10sampled textures. Actual Dawn compile succeeded but
that inherited layout is not the final contract. The pruned module needs only
4storage buffers/1uniform/no textures/no samplers. In this capture, retained
scene bindings are0:0,0:16,0:18; groups1/2 remain valid empty layout slots.

Final selected WGSL:53685bytes/SHA-256
`69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc`.
Dawn0.6.2/D3D12/RTX3060Ti pipeline2272.6068ms, full owned process3.605s;
errors/compilation diagnostics0, exit0. Initial unpruned pipeline2425.2904ms is
a different interface, NOT a controlled speed ratio. No warm/cold cache claim.
This stage does less work than Solar; do NOT present2.27vs25seconds as a measured
whole-renderer speedup or accepted full shader-decomposition result.

The final same module also passed actual native Naga CLI validation, stdout
`PASS Naga; no GPU pipeline or dispatch executed`. Validator EXE SHA-256:
dd22fd536c4fab560bf86a23289fc709a1c39e1594792e2fe281bd430d1976f0.
At this initial compiler checkpoint, no query buffers/dispatch/numerical comparison
had run. The follow-up linked above now executes selected queries through Dawn.
Native Vulkan/Metal, image/temporal/cost and ordinary frame integration remain open.

```powershell
powershell -NoProfile -File native/tools/measure-dawn-compile.ps1 `
  -Capture .air-agents/sky-fusion-217-20261106.airspc `
  -Backend d3d12 -Stage bodyQuery `
  -DawnModule .air-agents/dawn-node-062/node_modules/webgpu/index.js `
  -OutputDirectory .air-agents/FRESH-BODY-QUERY
```

The QA host consumes canonical captured Solar as an explicit BASE, rather than
forging a new captured frame. Provenance distinguishes body-query-prototype /
bodyQueryMain, baseline code hash and actual generated hash. Original captured
STAGES/schema stays five; ordinary compile mode remains captured-stage. The
watchdog requires the correct entry/mode in both records before success.

## Remaining Integration Gates

Bounded request/result ownership and selected captured-f32 numerical comparison
are now implemented in docs/body-query-runtime-2026-11-06.md. They preserve
the current ray inputs and root, but do not prove all caller arithmetic or final
half-float images. A storage boundary may affect allowed fusion/rounding.

Next split producer dependencies: sky view-body clipping precedes generation of
the twelve volume-Sun origins. Results must be current-query/current-view/body/
scene-generation only, with explicit storage dependencies and canonical reduction
order. Never substitute camera/view/volume origins for one another or use prior
frame values. Existing opaque solar queries must retain their own semantics.

Then require whole-stage image identity, changed-input/omitted-producer negative
controls, GPU memory/whole-component time and real startup measurements before
ordinary browser/native cohort activation. Shared WGSL does not itself provide
native host parity. Existing water/cloud/VR/native/full-goal requirements remain.

Raw compiler logs, prototype WGSL and test log are retained in
docs/evidence/dxc-pass-and-body-query-20261106/. Combined87testsPASS0skip include
10prototype source/ABI/layout/dispatch tests; two Codex specialists separately
handled report parser/review and prototype tests, now closed. No paid Cursor
retry, new terminal windows, driver/counter/security changes, runtime deployment
or ordinary GPU image/FPS claim. Publicd582/full original goal remains ACTIVE.
