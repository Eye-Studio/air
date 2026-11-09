# Forest Near/Far Shadow Integration

## Method And Ownership

The browser forest requests `cascadedSunShadows` alongside `staticSunShadows`.
All other scenes and default/native shader factories retain the existing
single-map layouts and exact WGSL output. This is not native cascade parity.

`rhi/cascaded-sun-shadow-pass.mjs` owns two existing real-mesh depth owners:
far2048 (16MiB) and near1024 (4MiB). Both draw the SAME complete indexed ground
and tree geometry, not collision proxies or only nearby casters. One engine
frame shares both snapshots across eyes/consumers. Sun-off/shadows-off views
do not demand a map; a later enabled view can demand it. Submission/discard,
partial encode and fence cleanup operate on both owners together.

`engine/render/forest-sun-shadow-focus.mjs` subtracts F64 render origin/anchor
before small camera offsets, then projects into the fixed forest frame. The
near receiver window is48m horizontal and8m vertical, clamped at forest edges.
It returns null outside full bounds, including far free flight, not an error.
`focused-sun-shadow-frame.mjs` crops XY only, preserving full caster Z and a
world-fixed snapped light grid. Near coverage blends over8texels into the
original far map; no enlarged blur kernel or finite-Sun softness is claimed.

New optional224B receiver = old144B prefix + near matrix/params at144/208B.
Shared source/packing: `shaders/webgpu/cascaded-sun-shadow-receiver.mjs` and
`engine/render/cascaded-sun-shadow-receiver.mjs`. Far and near must share fixed
mesh frame, Sun basis and exact caster Z. A disabled near map falls back to far.

`rigid-pro-pass`, `forest-grass-pass`, `webgpu-local-fog` and their shader
factories select the optional layout explicitly. Character uses320B = existing
240B prefix + near matrix/params, with depth binding2. Its old default WGSL hash
is unchanged. Only incident DIRECT sunlight is masked; ambient, local lamps,
fog extinction and camera-leg atmosphere remain separate. `rhi/webgpu.js`
coordinates preparation, demand and per-view receiver transforms; browser
modules expose the shared code rather than embedding a second implementation.

## Actual GPU Evidence

`node tools/forest-cascade-gpu.mjs <absolute-webgpu-index.js> <fresh-output>`
draws the real forest:79632 tree triangles, actual terrain and9094 grass tufts,
plus the actual rigid/grass/fog consumers at256x160. Fifteen controls include
far/near, disabled shadows, omitted tree casters, night, alternated warm frames
and camera motion. Depth/material match exactly between near/far;6545 pixels
change solar shading,9062 darken compared with shadows disabled. Night outputs
are byte-identical. All outputs are read; GPU/cleanup errors0.

Initial ungrouped run failed a positive-timestamp assertion on a quantized-zero
stage. Retained, not hidden. Corrected TEST measurement repeats each complete
clear+caster map pass16times and normalizes its positive aggregate timestamp.
Observed warm median far0.114688ms vs near+far0.149504ms (4samples each),
on D3D12 NVIDIA driver32.0.16.2114. This grouped component observation is NOT
whole-game FPS, interleaved frame timing, all-device cost or zero overhead.
Combined optional owner preparation154.37ms is not full engine shader startup.

`node tools/forest-character-lighting-gpu.mjs <dawn-index.js> <fresh-output> d3d12 cascaded`
executes the real character owner/320B uploads/binding2 on a simple receiver,
not an astronaut mesh. Six controls pass:2304receiver pixels,8dark/8lit and36fog
witnesses, errors0. Old default/static mode remains independently available.

Both runs and the initial failed log are retained in
`docs/evidence/forest-cascade-20261109/gpu.zip`, SHA256
47c85326889e24ae92cde6bc3f0aaa63625fed24a292b0be42f04178493bd057.
`tests/forest-cascade-gpu-evidence.test.mjs` authenticates all artifacts and
recomputes image/depth/material/night, raw timestamps and character controls.
`tests/cascaded-sun-shadow-host.test.mjs` executes production demand/packing;
exact source reversals preserve earlier immutable GPU provenance, not requalify it.

Independent selected-release runs also pass both GPU fixtures: all126 binary
controls (excluding timers/uploads) match root captures exactly. Selected full
suite3392PASS/40skip/0fail; final root6157tests/6119PASS/38skip/0fail. Default
assembly passes; offline Cargo check passes12.88s with59existing warnings.
Cargo/default checks do not execute native cascade pipelines.

## Acceptance Limits

Actual component images were inspected, not a normal browser game frame.
Full browser image/console/FPS, native cascade/grass integration, horizon/moving
Sun quality, real sky/fog incident surface irradiance and the complete project
goal remain OPEN. Production2ec0d4d02 is now independently verified after
successful Deploy42679838077: see `forest-cascade-release-2026-11-09.md`.
The previous grass pre-job CI failure is historical, not a current blocker.
