# Dry Glass Hit Deduplication

## Contract

`shaders/webgpu/ray-glass-transport-builder.js::compactOpaqueGlassTransport`
removes the duplicate `resolved: Hit` from the dry parent only. Canonical opaque
expansion stores exactly the same resolved hit in its sole leaf. Indexed Compose
now reads `parent.leaf.hit` for Beer/atmosphere gates and attenuation input.
Resolution, pathDist, skipAtm, three optical legs, weights, film, glow, ordering,
lighting helpers and Z12 ownership are unchanged. Full/default/water3024B sources
remain byte-identical to their canonical generation. No shader or pass added.

Dry parent layout: pathDist@0, skipAtm@4, leaf@16, stride192 (was288). Pixel base
remains528B, followed by three parents:1104B total (was1392). Manifest-derived
browser/native allocations follow that exact stride. A128x128 scratch tile is
17.25MiB rather than21.75MiB; this is storage reduction, not an FPS measurement.
Existing unique canonical assignment/opaque-leaf markers fail closed if changed;
tests mutate deletion/replacement/duplication of both identity assignments.

## Evidence

Codex Popper owned only `tests/glass-compact.test.mjs`, updated exact ABI and
Compose/identity/guard checks. Coordinator reviewed, integrated the shared builder,
ran real pipelines and owns acceptance. Worker closed; no duplicate paid worker.

Actual Vulkan RTX3060Ti tests: `glass_compact_matches_full_gpu`168 output channels
bit-exact, then `glass_compact_tile_edges_gpu`55944 output channels bit-exact.
Both execute full canonical3024B vs candidate1104B five-stage modules over two
reused frames, poisoned scratch/output, with six omitted-stage controls. Tiled
259x9 fixture covers128/256 edges/partial tails. External geometry/shading fixture
helpers are deterministic stubs: these are not all-scene optical proofs.

Native build validates active generated shared WGSL through Naga before pipeline
execution. Full Node1411total/1396pass/15skip/0fail. Targeted compact15tests:
13pass/2optional standalone-Naga skips; actual native Naga/GPU ran separately.
Web candidate bundle4c5f9363ea built successfully. No wet-path change intended.

## Native Reverse Control

Ordinary Vulkan1280x800 window/640x400 internal, default Orbit pose/FOV120,
reflections ready and120-sample rolling GPU medians. All variants retain the
already-published orbital glow filter; only dry Hit dedup changes. Temporary
1392B reverse-control builder had zero Git diff against HEAD before its build,
then1104B source was restored and rebuilt. No old route or user toggle retained.

| Variant | Glass group | Expand | Local | Solar | Compose |
| --- | --- | --- | --- | --- | --- |
| Candidate B | 11.64 | 3.77 | 1.19 | 1.69 | 1.32 |
| Original A reverse | 12.67 | 4.92 | 1.26 | 1.76 | 1.41 |
| Candidate B2 | 11.78 | 4.29 | 1.18 | 1.67 | 1.32 |

Units are milliseconds. Stage values sum per-tile medians; do not add them to
derive the group median. B samples varied10.86..11.64ms Glass; B2 around11.66..
11.78ms, reverse A12.61..12.67ms. This supports a bounded local improvement,
not an isolated-device whole-frame/browser/M4/Metal/XR speedup. GPU contention
from the preserved public Rocket is still possible; a control snapshot measured
100%/1890MHz/162.32W. No camera or running mission reset in that user tab.

Images in B/A/B2 retain actor, glass/ribs, stars and blue atmospheric limb; not
pixel-exact framebuffer comparisons. Final B2 HUD70FPS, reverse HUD66FPS are
observations only, not general FPS acceptance. Logs:
`.air-agents/native-glass-hit-dedup-profile-stderr.log`,
`native-glass-hit-control-stderr.log`, `native-glass-hit-dedup-final-stderr.log`.
Final PID27704/window46729348 left MENU (screenshot verified), one native window
at a time. Initial B launch inherited RUST_LOG=warn and was restarted from menu
with info logging before any accepted timing. Initial piped build-log path
failed because the wrapper temporarily changes directory; absolute log path
fixed it, the subsequent build completed. No app/compiler failure was hidden.

All-target Jolt CheckOnly passes. Production source is restored to1104B. General
browser/M4/Metal/XR and full-goal performance remain open.

## Browser Acceptance

Reused QA4445 on existing LAN HTTPS4173 with candidate4c5f9363ea and fixed
`qa=orbit-inside&framePerf=1&gpuPassPerf=1`. Full Glass/Specular/Atmosphere ready,
smooth fading ribs/refracted blue limb/stars image present, errors[]. QA returned
MENU and AX confirmed. No new tab/server or user-flight reset. Browser final
120sample GPU52.10ms/Glass43.91ms, CPU views40.90ms/upload34.45ms and RAF135.55ms
with large tails: still unacceptable. These are not an isolated old/new browser
pair and must not be compared to earlier111ms contested readings as a speedup.
Cold compile examples: Glass Prepare12.2s, Expand3.9s, local9.5s and Specular
solar13.0s; long compilation remains an open requirement, not solved by dedup.

## Publication And Aggregate Check

Runtime fc72e36591967206bdbbce43071ae02b78138e70 pushed main/release branch;
clean LAN manifest exact revision/dirty=false. Deploy40241930312 completed
success. Public `verify-web-release.mjs` passes that exact clean revision,
landing/game references, hashed bundles and declared UI assets. Public bundle
app.6d8df448a8.js. This is delivery evidence, not a public GPU-performance check.

To avoid selecting a favorable rolling window, coordinator also parsed every
n=120/warming=false/reflections=true GPU record AFTER the actual
`Shared Pro optional ready: Reflections` log marker. Sixteen windows per variant:
median of Glass-window medians B11.640832/A12.652544/B2 11.698688ms; Expand
4.281856/4.912640/4.281856ms. Windows overlap, not independent trial statistics.
Important: warming=false/reflections=true alone can precede optional readiness;
control A had early near-zero group records, excluded by the real-ready marker.
This corroborates the bounded result without promising whole-engine FPS.
