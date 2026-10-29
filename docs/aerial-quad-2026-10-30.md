# Adaptive Surface Aerial Perspective

STATUS: CLOSED / REJECTED for promotion after full-relief same-scene OFF/ON/OFF
measurements. Do not repeat this masked-lane approach as a performance fix.

Tools-only after rejection; game admission has been WITHDRAWN. This is spatial quadrature reuse, not the previously
rejected per-sample cooperative atmosphere or Direct sky wavefront. Direct sky,
secondary ray paths, visibility geometry and all canonical quadrature equations
are unchanged. It does NOT implement the complete Hillaire LUT architecture.
The production sky/aerial-perspective separation is contextual reference:
https://doi.org/10.1111/cgf.14050 (Hillaire,2020).

## Method And Limits

`shaders/webgpu/ray-aerial-quad.js` transforms the ordinary atmospheric stage
before closure pruning. An8x8 workgroup shares one integrated camera segment
within eligible2x2 quads. Eligibility requires four positive non-ring hits,
enabled atmosphere, camera outside water, normals dot>=.9999 and distances
within min(2m,1% of leader distance). Mixed and incomplete quads use canonical
per-lane integration. Two unconditional workgroup barriers follow initialized
metadata and leader production. No new GPU bindings/FrameUniforms/textures.
The final source has ONE static integrator call site: shared leaders and exact
fallback lanes use a combined execution mask before the second barrier. Their
local result is retained for fallback instead of duplicating the heavy call in
two branches. Initial two-call artifact5a840cfb is superseded for runtime QA.

Homogeneous-transfer length correction rescales the leader layer per pixel.
Ratio1 is exact identity; alpha<=1e-6 uses the linear limit without cancellation
or divide-by-zero; saturated alpha stays saturated. Clouds and per-pixel glow
remain in the cloned canonical effect wrapper. Sharing is an APPROXIMATION:
depth/normal agreement does not bound radiance or volume-shadow disagreement.
Do not call geometric edge fallback a proof of global visual equivalence.

The initially requested .1%/25cm gate shared zero pixels in a plane proxy.
With the actual proCameraRay scaling,789x610/fov70, camera[13,7,15] looking at
[2,1,-4], the relaxed gate shares347312/428970positive proxy pixels (80.96%).
This is analytic plane evidence, not actual scene coverage or FPS.

## Host And Acceptance

Historical candidate4a855e70/beb3ed01: loopback precision QA +framePerf=1+aerialQuad=1 exposed an explicit compile
button and disabled-until-ready checkbox. Baseline stays selected during
compilation. Pro reuses its existing serial compiler/cache and atmospheric
layouts; the same live scene can switch without recompiling all materials.
Cloud graphs select canonical atmosphere. Nothing auto-enables this in public.
QA panel/listeners retire on scene abort and late compilation cannot update it.

Codex Banach implemented only builder/tests; coordinator owns host and GPU gate.
Actual Naga exposed the initial reserved WGSL name active, corrected to
pixelActive. Canonical variants include line lighting false/default/true.
Focused9PASS including24Naga modules. Full development2546PASS/1skip/2547total,
56.96s before later HTML-only witness additions. These are not scene acceptance.

Actual Chrome GPU production modules with disabled terrain/water packets and
synthetic primary geometry:992020components, five daylight/sunset/night/edge/
airOFF cases, stereo offset3 and odd257x193viewport. Canonical output changes
up to.7155HDR at sunset; it is not a copy-only fixture. Shared-layer poisoning
changes22716pixels, proving the candidate branch executes. Edge/airOFF outputs
are exact; current smooth fields quantize identically to canonical rgba16f.
This does NOT cover volume-shadow discontinuities or real terrain.

The cheap geometry pass timing is worse: baseline~.393ms/adaptive~.524ms on
smooth plane; checker fallback~.459/.524ms (24samples, GPU timestamps). Clock
state is uncontrolled and precision quantized65536ns. This is NOT game FPS or
a reason to enable the approximation. One real full-relief same-scene A/B is
the next gate; if total cost or image regresses, reject without promotion.

## Executed Full-relief Comparison

Clean selective candidate4a855e70668c5d136d4ff779265ac76df3c52cff (base main95),
app.fafcb8442d.js/dirtyfalse. First clean full suite2409PASS/1skip/2410total,
54.82s; final one-call refactor12focusedPASS including24Naga modules; final
build122.5s. No private SkyFrame/LUT/cooperative shader WIP in this artifact.
Initial two-call artifact5a840cfb was never installed for runtime measurement.

Existing local HTTPS4173/tab1570324723, fixedqa=planet-shadows, same seed,
camera, date, fov, target resolution, DEM35/12/terrain16/2880/1072 and4photo
layers. Required Glass/Atmosphere pipelines ready before any burst. Candidate
compiled in the same scene14.484s, baseline stayed active. Each OFF/ON/OFF
burst submitted240frames and retained120GPU timestamps, with no query
truncation or admission skips. No foreground-FPS claim.

| Mode | Full GPU Median | Atmosphere | Trace | Direct | Glass |
| --- | ---: | ---: | ---: | ---: | ---: |
| OFF | 40.960ms | 10.944512ms | 6.750208ms | 17.891328ms | 3.407872ms |
| ON | 42.041344ms | 12.255232ms | 6.750208ms | 17.825792ms | 3.407872ms |
| OFF reverse | 41.287680ms | 10.944512ms | 6.750208ms | recorded separately | recorded separately |

The actual atmospheric work is slower, not faster. Unchanged Trace/Glass and
reverse OFF support this finding. Finite clock CSVs captured during/after
bursts: mostlyP0, graphics1890..1920MHz/memory7001MHz; ON includes an idleP5
sample after high-activity samples. These are not locked clocks/universal timing.
Current-run errors empty; preserve unfiltered historical console separately.
Actual ON/OFF images captured; visual similarity is not a quantified full-scene
radiance/volume-shadow error bound. The inherited coarse floor/fixture-sphere
composition is not final ordinary Earth artistic acceptance.

Evidence: docs/evidence/aerial-quad-2026-10-30/ground-{off,on}-report.json,
ground-off-reverse-report.json, clockCSVs, AX/images and full-console.json.
Isolated-v3 contains the final one-call GPU witness/poison result. Source host
locations: env/browser/aerial-quad-qa.js, env/browser/app.js,
rhi/webgpu-pro-pipelines.js, rhi/webgpu-frame-targets.js and rhi/webgpu.js.

The source dispatches the SAME number of full-resolution workgroups and masks
three lanes out of each eligible quad. It does not compact leader rays into
fewer dense waves. SIMD under-utilization plus synchronization is a plausible
explanation, not a measured hardware-counter attribution. A future spatial
scheme must actually reduce dense dispatch work (coarse producer + full-res
depth-aware resolve/explicit exact fallback), include all overhead, and keep
sky/stars/Sun/secondary transport ownership intact. Do not infer speedup from
fewer logical calls in the same waves or repeat this terminal A/B.

No public promotion/deployment. Full original goal remains open.

## Withdrawal And Next Boundary

After the terminal comparison, game index/app/RHI/frame-target/manifest changes
were removed, including the temporary controller and its live-host test. These
six core source files are byte-identical to development a609e626. A new
no-admission test prevents accidentally loading/compiling this rejected kernel.
The source-only builder, mutation/Naga tests and reproducible GPU fixture remain.
The fixture now invokes the builder explicitly, without a renderer feature flag;
its emitted baseline/candidate modules were checked byte-identical to the
executed isolated-v3 fixture after withdrawal. No extra default pipelines.

Local accepted02/app.8a33f2d108 restored after returning the candidate through
menu; its QA panel retired (count0). Candidate artifact parked recoverably at
.air-agents/dist-rejected-aerial-4a855e70; sole HTTPS4173 unchanged. No extra
server/native app/worker/compiler left active. Public was not redeployed.

Next architecture must use DENSE coarse invocations, not masked fine lanes.
A bounded candidate is a coarse producer storing transfer/validity and a
full-resolution depth-aware resolve with explicit canonical fallback. Its extra
texture/layout, producer cost, edge fallback, stereo/partial-view and resource
retirement all belong in acceptance; lower logical sample counts are not enough.
This is a next-step constraint, not implemented or accepted behavior.
Final withdrawal full development suite2545PASS/1skip/2546total58.95s,
Naga enabled. Source-only focused8PASS. Default core files remain unchanged
from a609e626; this is not a successful rendering optimization.
