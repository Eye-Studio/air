# Dense Dry Glass Lighting Dispatch

## Method And Invariants

`shaders/webgpu/ray-glass-transport-builder.js::compactOpaqueGlassTransport`
has exactly one opaque leaf per each of at most three parents. Previously local
and solar shading dispatched Z12 and admitted z=0,4,8; nine of twelve layers
returned without shading. Dry entries now admit Z3 with legIndex=gid.z. The
leaf/lighting helpers, three contributions, weights, ABI1104B, Expand, Compose,
Beer and atmosphere arithmetic are unchanged. No quality or optical leg removed.

`ray-pass-manifest.js::getGlassTransportStages` returns immutable dry descriptors
with Z3 for lighting phases; wet/default full remains Z12. Browser and native
export consume the same getter from the preceding host-integration checkpoint.
The diagnostic sky6 graph inherits dense ownership but stays OFF by default:
its independently measured frame-cost regression has not been overturned.

## Executed Evidence

Node full suite1442total/1427pass15skip0fail; focused
host4pass verifies exact old/new leg sets for counts0..3 and dispatch metadata.
Actual Vulkan compact/full fixture passes168channels and259x9tile cases55944
channels, two reused frames, poisoned memory and omitted-stage controls. The
full oracle still dispatches Z12; candidate depth comes from the production
getter, Z3. Sky6 fixture also passes55944channels; actual production original/
sky/solar pipelines create successfully. Numeric fixture stubs external scene
math and is NOT all-world physical/visual validation. Native binary build PASS.

Logs: .air-agents/glass-dense-z-gpu.log, glass-dense-z-js-final.log,
glass-dense-z-owner.log, glass-dense-z-native-build.log.

Ordinary Chrome QA tab1570324445 fixed orbit-inside/daylight/time12.5; candidate
app5b6ec026b8 B1 at120GPU samples: Glass39.71ms/GPU47.42ms, RAF125.85ms,
CPU52.20ms (scene upload38.60ms), errors[]. Ribs/stars/limb image inspected.
Matched Z12 control app64547567e6 at120GPU samples: Glass41.48ms/GPU49.02ms,
RAF126.70ms/CPU51.75ms. Z3 reverse B2 appdab80bf7e0 at120: Glass39.85ms/
GPU47.19ms/RAF125.50ms/CPU53.40ms. Fresh errors[] for each. Around4% lower
Glass GPU cost in this bounded browser view; no meaningful whole-game FPS win.
This is NOT a comparison to the previous turn's88ms control: native process
27704 has since been closed and host scheduling/clocks changed. A fresh matched
Z12 reverse control and Z3 B2 above preserve that newer host state. Working source was
temporarily reversed with apply_patch for that control build and restored fully;
never compare against an accidental mixed source/metadata graph.

Ordinary native baseline before closing27704:640x400, stage medians about
prepare2.22/expand2.62/local1.31/solar1.67/compose1.25ms; Glass10.24ms. This is
stage attribution, not a matched native candidate result. Existing user public
Rocket tab preserved; exclusive GPU and general foreground FPS remain open.

Ordinary native Z3 B1 PID24580/window47581316 image verified (actor/ribs/limb),
640x400 internal/FOV120, full optional-ready. Glass11.45ms; local1.078ms/
solar1.606ms. Fresh error/panic/device-loss scan empty. Z12 reverse control is
the exact prior binary preserved before relink, SHA256
349DB6235BDEE7DA7A6268A3AFBE43851721BE2075FAE317A5BB30FF875EB2A2;
PID9704/window71828318, same scene/settings image, Glass11.65ms/local1.189ms/
solar1.706ms after optional-ready. Initial10.24ms observation is NOT this matched
reverse control. B2 PID3828/window86837408 after full optional-ready:
Glass11.567ms/local1.078ms/solar1.601ms, sky slot0 as expected for FIVE stages.
Image inspected again, fresh error/panic/device-loss scan empty. Local/solar
reductions reproduce; small/variable whole Glass cost and other changed stage
times do not establish a universal native whole-frame gain. Final native menu
remains open; only one native window at a time throughout. Browser QA also MENU.

Accepted as bounded removal of unused dry shading invocations with numerical
and ordinary two-host checks. Water graph/ABI untouched. Main publication and
actual public asset delivery must be recorded separately, not inferred here.

## Independent Review

Codex Copernicus reviewed only underlying Expand intersections, no edits/builds.
Found redundant terrainPatchEnabledAt after terrainAtlasPatchBase validates the
same immutable header. Not implemented: empty-terrain Orbit does not exercise
it and compilers may already eliminate it. No claimed performance improvement
from that source-only review; worker completed and closed, no paid retry.

Full original game/platform/water/geography/rocket/XR goal remains ACTIVE.

## Publication

Runtime source4b9c02f3af776317dadc54b5dae9123f4ef9114b pushed main/release.
Deploy40248936614 build121336369780/deploy121336620847 completed SUCCESS.
Public HTTPS verifier confirms exact revision, landing/game bundle references,
app956c944814(1540763B), character49619c289a and declared UI asset bytes.
Clean LAN build revision4b9c02f3 verified by builder, appc20772607b.
This proves delivery, not public FPS or complete native parity.

Public ordinary Orbit was entered through menu in reused QA4445; loopback-only
qa=orbit-inside is correctly ignored on the public origin. Fresh core startup
still exceeded26s; public Glass Expand8848ms/local4450ms observed with uncontrolled
caches, not fast-compile acceptance. All five Glass and five Specular phases
plus Atmosphere reached ready; actual final image retains actor/stars/ribs and
blue planetary atmospheric limb. Fresh public error logs[]. Returned to menu
with AX verification. Ordinary public pose/time differs from local fixed QA;
GPU52.10ms/Glass43.32ms/CPU66.55ms and RAF139.40ms are NOT paired speed evidence
or an acceptable whole-engine performance result. Character upload-write36.25ms
is still a major stall. Core-only3.87ms earlier was not full-scene performance.
