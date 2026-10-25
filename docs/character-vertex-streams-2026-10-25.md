# Character Vertex Streams

## Method And Invariants

rhi/character-pass.js now binds four tightly packed vertex streams: position3,
normal3, UV2, previous-position3 at shader locations0/1/2/3, strides12/12/8/12.
The existing shared surface/Pro/shadow WGSL, indices, culling, material uniforms,
depth and motion correspondence remain unchanged. Shadow draws bind position0
only. This is browser RHI layout work, not a native vertex-format migration.

Ordinary Float32Array input views go directly to queue.writeBuffer with their
own byte offset and mesh source count. There is no full-mesh interleaving pass
or retained48-byte-per-vertex CPU staging mirror. Other numeric array types
keep explicit numeric F32 conversion; they are not reinterpreted as raw F64.
Remapped meshes gather all four streams into distinct retained scratch arrays,
including previous-position fallback. Resize/retirement owns all four buffers;
partial vertex allocation failures destroy the allocated subset.

engine/character/index.js declares authored mesh UVs staticUvs=true. That is an
explicit immutable UV/remap contract until mesh reupload. UVs upload once;
other callers stay dynamic by default. Different draw UV/remap/count overrides
still upload, invalidate static residency and restore canonical UV on return.
Do not mutate declared-static UV/remap arrays in place; reupload mesh or opt out.

For65691vertices: vertex storage48->44B/vertex; normal animated upload48->36B,
3153168->2364876bytes/draw (25% less). UV525528bytes once. Three dynamic stream
writes replace one interleaved write; more bindings/calls are not assumed free.
No GPU skinning, LOD loss, fewer triangles, default refit change or new shader.

## Verification

Codex Huygens implemented only tests/character-vertex-streams.test.mjs; five
independent mocked-device cases passed, no production edits. Coordinator added
static UV residency/override restoration. Existing staging test preserves winding,
changing current/previous poses and per-eye uniform checks while requiring no
ordinary staging allocations. Full1287tests/1286PASS/1SKIP/0FAIL,10.04s with
explicit CPU WGSL validator; build app8149e44822/character8e2f5a5163 PASS.

tools/character-vertex-stream-benchmark.mjs compares actual old/new pass bodies
with a mocked queue memcpy and all authored attribute bits before/after timing.
Frozen tools/fixtures/character-pass-fd934826.js is test-only, not a selectable
production renderer. Normalized LF SHA256 pinned2b8fe5e2e0f43dc6183133421c3c07236a01f801b7a77ac8bae3a6eb5184bae5.
300 alternating samples after80warmup:0.5178->0.0917ms median,0.6411->0.1222p95.
This is Node CPU packing/memcpy, not browser/GPU/game FPS.

Discarded experiment: exact position+influence dedup found47402unique positions
among65691vertices, but no identical full position/normal/influence vertices.
Conditional position reuse produced2.2184->2.2220ms skinning and was not shipped.
Do not repeat this candidate as an accepted performance gain.

## Browser Evidence

tests/character-streams-runtime.html loads the same production HTML, shaders and
host, choosing only the old test pass or current pass on loopback. Seed0x414952,
qa=lab-front, fixed camera/time12.5/dt0; same existing Chrome tab/viewport and
pixel scale. Explicit GPU-refit/CPU+GPU profiling on both arms. No extra tabs.
All reflection/atmosphere passes READY before rolling120sample observations.

Initial old pass: CPU encode-submit3.90ms/total9.95ms, GPU15.86ms.
Intermediate streams (before static UV): encode2.80/total8.30, GPU15.86ms.
Final streams app8149e44822: encode2.70/total8.65, GPU15.86ms. Full images
inspected/errors[]; attribute bit equality is from host tests, not a claimed
pixel-exact HDR screenshot comparison. Long CPU scheduler tails remain.
Final baseline return on app8149e44822: encode3.90/total10.30/GPU15.86ms, n120.
Thus reversible A/B/A encode3.90->2.70->3.90ms; GPU unchanged, not a total FPS
claim. Ordinary final Lab (no fixture/QA) all base passes READY; W/Space animated
movement/jump image checked/errors[]. No M4/native,
stereo runtime or100FPS acceptance; specular8.06ms/Direct5.83ms still dominate GPU.

## Publication

Runtime7adf03d055e8087e02d0bfdb48e6753ad9e44c66 deployed to airengine.tech.
Actions40172014975 SUCCESS; build-push121104655621/deploy121104864369 SUCCESS.
Trusted HTTPS verifier confirms revision/build2026-10-25T07:14:50.615Z,
app.3c2d2380ea.js1498714B/character.8e2f5a5163.js835212B and declared UI assets.
Clean source audit/build passed before push. Public startup checked separately
below; local A/B timings must not be presented as public matched FPS evidence.
Same existing Chrome tab ordinary public Lab app3c2d2380ea all base passes READY,
W/Space animated image/errors[] and Menu accepted. No QA/override flags; left
public menu. Owned4202 stopped/no listener,4173 preserved, no live workers.
