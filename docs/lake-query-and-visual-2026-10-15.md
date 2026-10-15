# Lake query and visual investigation, 2026-10-15

## Release Boundary

Selected base: 33572b4893a3f56a6386ce6373cffd60db3616ad.
This is an uncommitted candidate, NOT a lake transparency/wave fix and NOT
approved for publication. Public web remains eb7826eb.

## Checked Surface Query

`shaders/webgpu/ray-water.js` now exposes `queryWaterSurface` with HIT, MISS,
EXHAUSTED and INVALID. The legacy wrapper still maps non-hits to its old miss
sentinel. Production selectors have NOT yet adopted the checked contract.
The unresolved interval retains the full clipped admission interval: the old
minimum march step does not prove an empty prefix. This is not a certified
earliest-root algorithm or an acceleration structure.

The Cursor worker water-root-status-20261015-122bc327 changed exactly its two
allowed files. Integration added finite input guards and a final past-end check.
The actual Vulkan witness initially found NaN storm returning HIT; explicit raw
packet/time checks fixed that observed failure.

Reproduce the GPU numerical witness from this tree:

```text
node native/tools/water-surface-status-fixture.mjs .air-agents/water-status-new
cargo run --offline --manifest-path native/Cargo.toml --bin water-surface-status-probe -- .air-agents/water-status-new vulkan
cargo run --offline --manifest-path native/Cargo.toml --bin water-surface-status-probe -- .air-agents/water-status-new dx12
```

The fixture uses the actual shader factory, replacing only its iteration limit
to admit controlled zero-budget cases; normal cases use 128 iterations. Actual
RTX 3060 Ti Vulkan and DX12 both passed 44 readback words (11 cases). Changing
EXHAUSTED to MISS with `--negative` failed Vulkan word32, expected. Output/status
comparison is not a full-frame visual, production binding or performance test.
Logs: `.air-agents/water-status-{vulkan,dx12,negative}.log`.

Assembly checker now recognizes actual WGSL struct constructors rather than
reporting them as unresolved functions. Projection tests reverse only the new
root-query block using the frozen old factory output fixture; unrelated prior
projection hashes remain unchanged. Full suite before QA camera additions:
1039 total, 1038 pass, 1 skip; assembly/build and diagnostic Cargo/Naga pass.

## Actual Lake Inspection

Reused browser tab1570322868 on local HTTPS4196. All enabled pipelines became
ready for candidate app.f42a863d3e; no console errors were reported. Default
storm .15 / wind4 shows almost mirror-like water with subtle displacement.
Actual maximum storm1 / wind12 visibly changes the three-dimensional horizon
and wave crests, but shows stippled artifacts. This is NOT visual acceptance.

Terminal-status view has green opaque-bed contributions mixed with cyan/blue
sky, not a uniform missing transmission. It does not prove correct final light,
attenuation or repeated-interface behavior. The initial camera looks almost
horizontally from 2m above mean water; stronger reflection there alone is not a
Fresnel bug. A downward and underwater comparison is required.

Source + independent Codex Franklin review confirmed four linear height-field
bands (4/12/35/80m), real geometric root displacement and consistent local-meter
packet delivery. Maximum absolute height bounds: .25615m at defaults, 1.09m at
storm1/wind4, 3.27m at storm1/wind12. Bounds are not simultaneous crest heights.
Fine ripple, breaking crests, spray and caustics are not implemented here.

Captures in primary ignored evidence directory:
`.air-agents/evidence/lake-20261015/{above-before,status-before,maxstorm-before}.png`.
The automated view ran near 1Hz; its 77-117ms GPU samples were NOT a valid matched
foreground performance acceptance. No claim of a frame-rate improvement.

`env/browser/lake-qa.mjs` and local-only `setupWaterTransportDiagnostics` now
offer surface/bottom/underwater cameras in one warmed scene, with explicit
pressed state. They change the authored-frame camera only, not water shading,
weather, packet values or pipelines. `tests/lake-qa-camera.test.mjs` verifies
the rotated planetary frame and eye/aim height relationships. This diagnostic
addition is not exposed in ordinary gameplay and does not fix the water.

The rebuilt app.d06c439183 reached all enabled passes ready in the same tab,
with error log empty. All three camera buttons worked without reload/compilation.
Maximum-storm bottom view shows an almost uniform green transmitted bed;
underwater upward view shows a blue transmitted sky. These views do not contain
an object-through-interface witness and do not establish acceptable ripple,
breaking or clear-water presentation. Saved `bottom-max.png` and
`underwater-max.png` beside the earlier captures. Restored original storm .15,
wind4 and the surface camera through actual UI controls; left the tab running.
Full suite after camera addition: 1040 total, 1039 pass, zero fail, 1 skip.
The camera handedness test now covers the sixth warm-switch assignment, with
the same handedness assertions as the existing five. Assembly check passes.

## Remaining Gates

- Inspect downward transmission and underwater Snell window with all passes ready.
- Fix repeated-interface terminal exhaustion without the rejected 30-40ms queue.
- Preserve unknown root-query states in actual consumers with a recovery policy.
- Add fine ripple and shore breaking with bounded GPU cost, not just normal tint.
- Real foreground matched GPU timings, console checks and cross-platform parity.

## Secondary Consumers And Path Precision Follow-Up

Cursor job water-consumer-status-20261015-83379ea6 completed in225.7s, exact two
allowed files, zero scope violations. Integrated shared event selection in both
production secondary consumers, one checked query each, unchanged leaf ABI and
number of rays/passes. Exhaustion admits only opaque/radial events strictly
before the unresolved lower bound. Other exhaustion retains prior path/weight
and no invented hit. Invalid payloads cannot become sky. Primary `ray-scene.js`
still uses the legacy hit/miss wrapper; this change does NOT close that gate.

`native/tools/water-consumer-status-fixture.mjs` runs the actual production
parent and child with controlled query/opaque callbacks. Old source failed
word0 (SKY2 vs EXHAUSTED3). Expanded31cases/124words pass actual Vulkan AND DX12;
negative exhaustion-to-miss injection fails word0. Includes wave-before-opaque
parent split (both leaves), child wave truncation, underwater radial before/
equal/after unknown lower with prior7m, malformed HIT/lower-bound rejection.
Radial equality intentionally uses the actual radial result to isolate ordering,
not independently establish the radial formula. Expected path lengths are f64.
The generic probe permits0.0005m error for the path column, exact other columns.

Independent Codex Fermat review found initial coverage and malformed HIT gaps.
They were fixed; follow-up found no new actionable finding in that scope and
independently passed9 focused Node tests. No visual/performance acceptance.

The object witness above was missing in the earlier uniform-bed view. QA now
repurposes two existing frozen spheres: one submerged at mean level-2.5m,
one crossing mean level. Ordinary gameplay unchanged. Actual all-ready appf82
shows the white submerged object in shaded bottom view; terminal diagnostic
replaces that area, ruling out a primary opaque bypass at default weather.
Maximum weather visibly distorts the object but introduces stippled failures.
Captures `witness-{bottom,status,surface}-f82.png` and
`witness-{bottom,status}-storm-f82.png` are in the earlier evidence directory.

### Reproduced Stipple Precondition

`native/tools/water-downward-grid-fixture.mjs` samples1024 downward camera rays
through the actual four-band factory at storm1/wind12/time12.5. All have a
crossing by continuity: eye residual is positive and each ray falls below the
global field minimum while remaining in the disk. Root-only4096words PASS.
However, actual secondary launch/travel recovery failed both identity frame
(word142) and rotated23degree camera-relative frame(word18): the backward Newton
solve demanded a1um correction despite f32 field/transform rounding and the
surface solver's0.5mm geometric root accuracy. Unsupported travel becomes zero
radiance in lighting. This is a numeric reproduction, not pixel-by-pixel proof
that it explains every stipple.

The candidate shares `waterRootDistanceTolerance()` between root admission and
backward optical-path convergence. It still recovers `candidateT=t+correction`
(NOT zero distance or dot(up displacement, ray)), checks both disk endpoints,
and requires negative derivative throughout candidateT+tolerance using the
global curvature bound. CPU counterpart uses the same0.0005m accuracy. Existing
independent bisection/sloped/flat path tests pass. This is renderer geometric
accuracy alignment, NOT a certified f32 root-error interval or exact optics.

Actual rotated1024-ray launch/path flags4096words PASS Vulkan AND DX12. A
negative fixture restoring only the1um threshold FAILS word18 again. After
path change,124consumer words rerun VulkanPASS. Full1050total/1049PASS/1skip,
assembly/buildPASS; diagnostic native app Cargo/NagaPASS before latest path edit.
New app.e7dd00fad0 compiling in tab1570322872 (old tab absent before replacement).
Same HTTPS4196 server. Do not restart live compilation. Weather max retained
for a matched image comparison; restore .15/4 after it. No publish yet.

### Actual Path-Fix Image And Restored Weather

All-ready e7dd00fad0/errors[] in the same tab. After actually applying storm1/
wind12, both bottom-object and surface-wave views have lost the dense stippled
holes seen in f82 at the same camera/time/weather. Captures:
`witness-bottom-storm-applied-e7d.png`, `surface-storm-applied-e7d.png`.
This is local visual evidence for that artifact fix, not full water or FPS
acceptance. Fixed-frame tests do not establish temporal animation quality.

A false comparison was caught: after reload the restored sliders showed1/12,
but `waterWeather` was independently initialized with defaults.15/4. Applying
Home/End through both sliders restored actual max weather and the expected
object distortion. Do not infer effective weather from slider labels alone.
`env/browser/app.js` now reads all actual controls initially, after asynchronous
scene construction, and on any weather input; equality checks all fields.
`tests/water-weather-restored-controls.test.mjs` verifies real state/body mapping
and both scene-entry/input call sites with restored values. Full1051/1050PASS/
1skip and buildPASS. New app.cd2bc17174 loading in the same tab for a no-input
automatic weather-restore check. Numeric shader unchanged from accepted e7d
artifact comparison. Original .15/4 should be restored after that check.
