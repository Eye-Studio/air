# Transport binding state optimization

`rhi/webgpu-glass-transport.js` removes repeated identical setBindGroup calls
inside each normal grouped compute pass. Scene/effects groups0/1 are set once
after the first pipeline. Group2 changes only when the exact group object OR
tile dynamic offset changes. State is local to one encode/pass, never persistent
across frames/views. Split diagnostic passes bind all groups afresh.

All transport pipelines share identical lower layout objects in
`rhi/webgpu-pro-pipelines.js`; write/read differences affect only group2.
Every pipeline change, tile-major dispatch, workgroup XYZ/depth and scratch
dependency stays intact. No WGSL, resources, shadow geometry or quality changes.
Native command generation is unchanged: this is browser CPU encoding work,
not a new native feature or portable saved pipeline binary.

At845x580 internal/128x128 tiles,35tiles over direct3/specular4/glossy4 stages:
385pipeline switches and385dispatches remain unchanged. Transport bind calls
1155->216 (two lower binds plus two group2 transitions per tile per family).
This counts command reduction, NOT measured CPU milliseconds or FPS.

## Source and runtime evidence

Cursor625ef8e5 timed_out180.972s, no violations, two partial files, no final
report; not a completed worker task. No paid retry. Coordinator reviewed the
patch, fixed the cross-VM-array oracle (main-realm Array.from), and avoids giant
fake buffer diffs by keeping mapped bytes private. Full test execution and
runtime acceptance are coordinator evidence, not attributed to the worker.

Independent Codex Zeno source review found no functional regression but a
missing offset-only mutation control. Coordinator added all-write/multi-tile
oracle and proves deleting the offset comparison fails; repeated encodes on
one encoder, same-slot resize and injected binding-failure/recovery also pass.
Production pipeline-layout identity test exercises the real Pro factory with
fake GPU descriptors. Existing split-stage diagnostics remain exact.

Actual SAME Chrome3/tab2724 trusted4196 QA lab-front, appaa69818b7a/character743,
seed/time/pose/resolution unchanged, full required stages ready01:18:53.658Z,
captured errors empty.1584450RGB pixels outside the original fixed UI masks
EXACTLY match frozen pre-change world-capability-candidate-20261015.png.
Raw primary .air-agents/transport-bind-candidate-20261015.json/png.
Ordinary Menu exit passed. No viewport override or active compiler remains.

RAF~1s and low-power GPU clocks still make these conditions unsuitable for a
matched foreground frame-performance claim. Current screenshot preserves the
full character/shadow but does not prove motion/stereo/active-water/M4/native
acceptance. Actual Lab has no primary glass; generic glass binding transitions
are host-tested, not an active-glass GPU image test in this milestone.

Build/assembly pass; full1008/1007PASS/0FAIL/1SKIP. No shader
source changed, so the previous native default-world Cargo check remains
applicable, not a fresh native visual run. Public release4b53 is separately
accepted in docs/public-release-4b53-20261015.md; this candidate is not that
served runtime until explicitly published and verified.
