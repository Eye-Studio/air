# Post-change solar history GPU check

Against dd1ff4a23, actual Dawn D3D12 execution completed exit0 in 0.675s.
Command (PowerShell):

```powershell
$env:AIR_SOLAR_CONTENT_MUTATION='1'
node tools/atmosphere-solar-history-pass-gpu.mjs .air-agents/dawn-node-062/node_modules/webgpu/index.js .air-agents/solar-content-lifecycle-20261114
```

28 frames passed, zero uncaptured GPU errors. Actual scene buffers and the
updated history owner ran. Uploaded geometry feeds synthetic hit depth.
Reset frames 0/13/26 were half-float exact to canonical; completed reuse
frames 12/25 passed the unchanged one-half-step gate, and different geometry
produced different transport. Raw pairs, keys, report, generated shaders and
driver snapshots are retained in the output directory.

The driver converts error-scope errors to rejected promises, so this run proves
continued successful GPU behavior, not the newly fixed resolved-error branch;
that branch has dedicated host tests. This is not a full-RHI primary producer,
ordinary Rocket/Earth scene, FPS measurement or production activation. No browser
tabs, servers, renderer defaults or deployment changed.
