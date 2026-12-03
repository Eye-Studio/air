# Cooperative Secondary Sky

## Current API And Invariants

`ray.createSpecularCooperativeSkyPassWGSL(baseSource, capabilities)` is a shared
WGSL factory in `shaders/webgpu/ray-specular-cooperative.js`. It requires explicit
worldGeometry=true, primaryWater=false, cloudTransport=false, bytesPerPixel384
and parses actual compact record layouts. It is NOT selected by ordinary hosts.

Input is the real compact Specular stage source containing scene/target/tile
bindings and sky dependencies. The factory reads existing tile-local leaves,
skips non-specular/disabled/opaque/out-of-viewport records, and writes ONLY
eligible leaf.color. Record strides/offsets/bindings unchanged. No new full-frame
temporary texture or12-layer sample array. Tile query count is bounded by
storage capacity and rejects product overflow. Tail lanes participate in both
barriers. Use the shared `getAtmosphereCooperativeDispatch(tileWidth,tileHeight)`
host mapping, NOT8x8 dispatch or four continuation Z layers.

Four rays share64threads;12lanes per ray perform canonical solar/scattering
queries, one clips the view ray, one obtains camera sun depth, and one reduces
the12samples in canonical order. Existing atmospheric quadrature is reused.
`createAtmosphereResolvedSkyWGSL(name)` lifts the canonical clear-sky compositor
for both primary/secondary use, preserving stars, sun, ring glow, disabled-air
body clipping, camera bias and optical depth. Secondary sky does not quantize
to half or apply water Beer; later transport composition retains that ownership.

## Gates

Initial source/layout/Naga + existing primary builder checks13PASS. No real GPU
numeric/cold-cost/scene acceptance yet. Shared resolved-sky extraction must not
change primary generated source. Wet multi-leaf, clouds, ordinary graph dispatch,
native scheduling, full image/startup/FPS and public delivery remain OPEN.
Previous simple six/seven-stage experiments are REJECTED and tools-only; do
not rerun them (`docs/specular-solar-splits-2026-10-28.md`).

Later Vulkan pipeline admission on RTX 3060 Ti: the single-file
`staged-compile-probe` measured 11,444.3 ms for the full native Solar stage
and 709.6 ms for the isolated cooperative sky stage. Driver cache was not
controlled. These are different workloads; the remaining Solar stage must
also be measured and composed with the sky candidate before comparing total
compile time. No dispatch or image equivalence was checked in this probe.

Second probe from the exact generated native `world-dry-relief` Solar source:
`tools/stage-specular-cooperative-compile-qa.mjs` stages the sky and replaces
only the former sky call with the compact leaf color for the Solar remainder.
Vulkan admitted both: 706.4 ms for sky and 5335.4 ms for the remainder
(6041.8 ms total). The earlier unsplit sample was 11444.3 ms. This is a
compile-only lead under uncontrolled driver cache, not a rollout result.
Numeric dispatch and full-scene image/cost checks are still required.

Native Vulkan full-scene ABBA at 640x400 (`AIR_SPECULAR_COOPERATIVE_SKY_AB=1`)
substituted only Specular in the authored Planet view. Primary and HDR hashes
matched; zero HDR pixels changed. The Specular stage had paired cost +0.720 ms
(arm medians 2.548 and 3.465 ms). Do not enable by default: compile savings
do not justify this measured steady-state penalty. Other views remain untested.

Windows compile follow-up (RTX 3060 Ti, 2026-12-01): the single-file probe
uses the native host's DX12 compiler selection and reports the selected
compiler and fallback status. The unchanged `world-dry-relief`
`specular-solar-lighting.wgsl` (`specularMain`) passed in **9343.4 ms** on
DX12 with SDK 10.0.26100.0 DXC, no fallback, and **9.0 ms** on previously
exercised Vulkan. An earlier FXC probe was stopped after more than a minute;
it did not yield a completed compile time. Driver caches were not controlled;
the Vulkan time is not a cold bound and the DX12/Vulkan numbers are not a
cold A/B. The probe creates a pipeline but does not dispatch or draw a frame.

DX12/DXC control on the same adapter and SDK: `world-dry`
`specular-solar-lighting.wgsl` (`specularMain`) passed in **5050.8 ms**.
This is a different shader profile with uncontrolled caches, not a causal
measurement of the relief intersection alone. Do not select `world-dry` for
Orbit on the strength of this number: native `renderer.rs` supplies Orbit's
overview relief packet and the current Solar stage can query that surface.
Any cheaper query must preserve hit and occlusion coverage in full-frame QA.

Scalar overview solver control: in a generated QA copy, replaced the loop's
`vec4f` sample state with `globalReliefField` and a loop-invariant
`globalRelief[6] * rdLen`, keeping the step cap, retry and hit logic. The same
DX12/DXC probe passed in **9124.0 ms** versus the preceding **9343.4 ms**
baseline. A single uncontrolled pair does not establish a useful gain;
this rewrite was not retained and there is no image or runtime cost claim.
