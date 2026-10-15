# World geometry shader capability

The renderer accepts immutable `worldGeometry` (default true), independent of
primary transmission. The browser Lab declares false; Earth/orbit/Lake declare
true. Local recognized QA may force the old full-world baseline with
`worldGeometry=full`; public query strings cannot disable required features.

`shaders/webgpu/ray-header.js` specializes only `uGravityBodyRadius` to literal
zero when false. All other header bytes, uniform ABI, material/light/character
and optical policies remain unchanged. `ray-pass-manifest.js` forwards this to
every header chunk, including resolve/focus and staged transport generators.
`rhi/webgpu-pro-pipelines.js` supplies the same capability to plain and staged
shader generation. Native generation currently keeps default true: no claim of
native scene specialization. This is compiler-visible absence, not a new shader
pass or a claim that generated WGSL has removed all unreachable world helpers.

`rhi/webgpu.js` validates the boolean before requesting the GPU. A world-free
renderer rejects any frame whose body radius is not exactly zero before frame
mutation, encoding or scene uploads; topology changes need a new renderer.
Water is not disabled by this capability, and lamp glow is preserved.

## Evidence

Cursor adaa78b7:170.083s/exit0, exactly three allowed files, no violations;
snapshot HEAD0ed89f18 with current Lab radiometry. Three focused tests passed.
Coordinator integrates host guard/QA baseline and extends lifecycle fixtures
without weakening cancellation assertions. Full1003/1002PASS/0FAIL/1SKIP;
web build app1ec2f68299/character743392b617 and assembly passed.

Codex Jason reviewed selected source read-only, no findings;14 scoped tests
passed, closed. Guard/source fixtures are not full GPU host integration tests.
Cargo offline check passed, nine warnings; native keeps the old default-world
shader. No native visual or native-Jolt production acceptance implied.

## Actual browser A/B/A2

Same existing trusted localhost4196 Chrome3/tab2724, fixed seeded lab-front,
1690x1160 output/internal845x580, GPU refit opt-in, AA/DOF off, all sixteen
required pipeline stages ready/errors empty in each arm. A app968 used the
original uniform radius; B app1ec2f68299 specializes radius0; A2 the SAME new
bundle with loopback worldGeometry=full restores the original shader.
First-trace to final readiness:255.072/27.145/229.007seconds. Stage durations:

| Stage | A | B | A2 |
| --- | --- | --- | --- |
| specularLighting |59.379s|3.805s|51.877s|
| glossyExpand |36.017s|9.149s|33.822s|
| glossyLighting |67.439s|3.661s|58.251s|

A2 remained slow after B, supporting a specialization effect rather than only
driver warmup. These are observed pipeline creation durations on this Windows
host, not guaranteed cold disk-cache measurements, one-second compilation on
all hardware, or a GPU frame speedup. Warm GPU A17.83/B18.22ms, CPU15.60/16.40
with noisy scheduler tails: no steady frame/FPS improvement established.

Raw primary .air-agents/world-capability-{baseline,candidate,repeat}-20261015
json/png. Outside UI rectangles [0,0,190,135],[220,0,1100,110],
[1400,0,1690,170],[1200,900,1690,1160],[0,1000,480,1160],1584450visible RGB
pixels match EXACTLY for both A/B and A2/B, including full character/shadow.
Not HDR/all-angle/movement/optical quality proof. Ordinary A2 Menu exit passed.

Picking a scene from a QA URL retains QA parameters. The attempted ordinary
entry therefore restarted full QA, not ordinary gameplay. Coordinator stopped
admission through Menu and used the landing link's owned-teardown wait before
trying a clean ordinary URL. Preserve that queue across observation timeouts;
do not claim this retained-QA boot as a normal-scene acceptance.

Clean landing -> GROUND -> Lab succeeded at /ground/?scene=lab-room, no QA,
no GPU-refit opt-in. All stages ready00:57:47.163Z; image exterior back/suit,
captured errors empty, ordinary Menu exit passed. Raw primary
.air-agents/world-capability-ordinary-20261015.json/png. HUD20-22FPS at this
larger viewport is an unpaired observation, not playable100Hz acceptance or
proof of a regression. This milestone improves startup, not steady rendering.

Remaining goal gates include persistent document GPU ownership, native/M4
parity and performance, all requested water/geography/audio functionality.
