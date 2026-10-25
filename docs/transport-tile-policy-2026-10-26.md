# Bounded Transport Tile Policy

## Contract And Sources

`rhi/glass-transport-plan.js::selectTilePlan` selects a128 or256 square edge,
clamped to actual view dimensions. It validates the existing128 plan first;
malformed dimensions, stride, limits or mixed explicit tile dimensions fail.
256 falls back to128 only for scratch buffer/storage or XY dispatch limits.
The original `createPlan` API and its default remain128 and serve as control.

`rhi/webgpu-glass-transport.js` uses256 only for records <=512B (at most32MiB
scratch before clamping), otherwise128. Current dry Direct16B and Specular384B
qualify; Glass1392/3024B, water Direct816B/Specular1024B and Glossy5344B do not.
All five/six optical stages, per-stage Z depth and tile-major dependencies stay
unchanged. No ray count, shade helper, effect, physics or rendering resolution
is reduced. Each owner freezes its base tile shape; smaller stereo/compare views
cannot reselect a larger tile than the allocation even if their limits permit it.

The opt-in `framePerf=1&transportTileSize=128` retains the old control, while256
tests the rejected global-large-tile candidate subject to adapter limits.
The `compact` diagnostic value reproduces the accepted ordinary policy.
No query override applies without framePerf. The planner's explicit
preferredTileEdge is host-independent; native currently retains its existing
tile policy. This does not establish native/Metal/M4 performance parity.

## Runtime Experiment

Same existing Chrome3 QA4445, HTTPS4173 ordinary Orbit pose/settings, screenshot
1689x1275, visible/focus=true. Warmed full Glass/Specular/Atmosphere and rolling
120samples, errors[]. New runtime images retain astronaut, stars, glass/ribs and
atmospheric limb. Absolute time/exposure not frozen, so no image-bit/FPS ratio
claim. Prior native menu and user's public Rocket were not restarted.

Control A from previous attribution: GPU54.53ms, Glass43.84ms, Specular5.87ms,
Direct2.49ms. Global256 candidate app.fe2dfc7f8f: GPU56.89/Glass48.23/Specular3.87/
Direct1.93ms, CPUviews33.95ms. REJECTED: increasing all scratch working sets
regresses Glass; fewer commands alone did not establish a CPU improvement.

Selective B app.7d9c82e5a3: GPU53.05ms, Glass44.34ms, Specular4.03ms,
Direct1.90ms, CPUviews17.40ms in one window but30.50ms in a later window.
Reverse A2 SAME bundle without the flag: GPU54.66ms, Glass43.97ms,
Specular5.54ms, Direct2.49ms, CPUviews33.65ms. Accept the consistent per-group GPU
improvement for compact Direct/Specular; do NOT claim a reproducible CPU gain
or that this solves overall low FPS. Glass remains the dominant GPU cost.

Final ordinary policy B2 app.7dbe91846c, no tile override: GPU52.89ms,
Glass44.24/Specular3.96/Direct1.84ms (120samples), errors[], actor/ribs/limb image
retained. CPUviews41.85ms in this window is NOT a CPU optimization success.
Then clicked Free view: later rolling median views0.20ms/CPUtotal11.70ms while
GPU52.76/Glass44.27ms stayed similar. This changes the next CPU investigation:
isolate presenter `composeViewCharacter`/`resolveCharacterDraw` and
`rhi/character-pass.js::draw` vertex uploads/view motion, not just transport
encoding. This is a mode-boundary observation, not proof of one culprit call;
camera mode also changes character preparation. Returning to MENU verified by AX.

## Executable Evidence

`tests/transport-tile-policy.test.mjs` covers default/control identity, actual
capacity/dispatch fallback, malformed descriptors, complete non-overlapping
partial pixel coverage, parameter offsets, stereo/resize/reuse and immutable
owner capacity. Codex Meitner wrote the initial13tests and exposed null/mixed
tile-policy normalization; coordinator fixed it, reviewed and added default/
diagnostic matrix. Agent closed. Other transport ordering/profiling tests pass.

Actual Vulkan `glass_compact_tile_edges_gpu` executes canonical five-stage
fixture entries at259x9: full untiled oracle versus compact untiled,128 and256,
with bounded scratch, real partial tails and two reused/material-context frames.
55944 channels bit-exact; all six omitted-stage controls rejected. Original7x3
168-channel test rerun and passes. Input fixture geometry/lighting are stubs:
this proves tile addressing/continuation agreement, not all physical optics or
actual browser Direct/Specular pixel equivalence. GPU tests use separate per-tile
submissions to publish immutable uniform contents; production keeps one encoder
with dynamic-offset parameter packets covered by host tests. No production wait.

Commands: `node --test tests/transport-tile-policy.test.mjs
tests/transport-bind-state.test.mjs tests/transport-stage-profiling.test.mjs`;
`cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
--features native-jolt glass_compact_ -- --ignored --nocapture` with configured
native toolchain. Logs `.air-agents/glass-tile-gpu-final.log` and
`.air-agents/transport-tile-final-tests.log`. Neither tests nor push establish
site delivery. Preserve all original platform/water/world/rocket/XR goal gates.

Final full JS suite1392total/1377pass/15skip/0fail; targeted transport21pass,
both ignored native Vulkan tests executed and passed; web build/diff check pass.
