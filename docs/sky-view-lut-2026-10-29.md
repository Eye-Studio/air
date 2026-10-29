# Sky View LUT Candidate, 2026-10-29

## Scope And Ownership
Diagnostic only: `framePerf=1&skyViewLut=1` selects a camera-centred 256x128
RGBA16F sky-view atmosphere texture and the existing per-view SkyFrame owner.
Ordinary browser defaults and native scheduling are unchanged. Shared WGSL
factory lives in `shaders/webgpu/ray-sky-view-lut.js`; no independent atmosphere
equations or platform-specific approximation were introduced.

The earlier compute pass integrates canonical unbounded atmosphere once per
angular texel; consumers sample only the two unbounded atmosphere call sites.
Bounded surface aerial perspective, sun/stars/clouds/ring glow and geometric
queries remain unchanged. This is a filtered approximation, not exact ray
transport. Group0 bindings20/21 are sampled texture/sampler; producer storage
texture uses group2. No ninth storage consumer buffer is added.

`rhi/webgpu-sky-frame.js` owns one texture per view-uniform identity, weak scene
registrations and fence-before-destroy. Same-frame reuse is checked before
uniform writes. Producer inputs do not alias consumer outputs in one pass.
Both poles are represented explicitly; consumer V remaps to texel centres.
U wraps and V clamps, avoiding the initial zenith filtering error.

## Executed Gates
- Full Node suite:2306 pass/21 skip/0 fail; build succeeded. These are not GPU performance proof.
- `AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe node --test tests/sky-view-lut-builder.test.mjs`:6 pass, including actual Naga validation of producer and both consumer forms.
- Real GPU mapping fixture:16 frames/844 rays/40512 components, maximum filtered error0.0007588003222670503 and roundtrip error0.0000014445083289515992; omission control correctly fails at0.75. Controlled radiance, not physical atmosphere quality proof.
- Full game ready with scoped console errors empty. First bounded GPU run:240 submitted frames, last120 median47.874048ms/p9549.1552768ms; LUT5.767168ms, prepare12.648448ms, atmosphere10.551296ms. Raw `evidence/sky-view-lut-2026-10-29/burst-on.json` and `burst-on.jpg`.
- Paired baseline COMPLETE: same tab/bundle1577x1221, fixed daylight/camera/data,240 submitted frames per variant, full demanded readiness and no console errors. Baseline56.033280ms/p9556.6919168 versus LUT47.874048ms/p9549.1552768: observed14.56% lower whole GPU median, including the5.767168ms LUT producer. Baseline prepare27.000832ms versus12.648448ms. Trace6.750208ms and solar visibility2.424832ms match in both runs; atmosphere10.485760 versus10.551296ms is unchanged within this observation. No query truncation. Raw baseline `evidence/sky-view-lut-2026-10-29/burst-off.json` and `burst-off.jpg`.
- Baseline burst clock observation: RTX3060Ti P0,1920MHz graphics/7001MHz memory,77% utilisation,124W. No contemporaneous clock capture was retained for the earlier ON burst; comparable unchanged pass timings support the comparison but do not replace that missing observation. Do not claim a universal hardware speedup or whole-startup improvement.
- Decoded JPEG regional comparison (8-bit RGB): static terrain/objects ROI[0,180,870,850],2218500components,mean absolute error0.00026234,max4; unobscured sky ROI[1150,0,265,95],75525components,mean absolute error0.0909633,max3. Diagnostic overlays excluded. This checks this daylight view, not sunset/orbit/water quality. Visual comparison shows no new region-scale artifact.
- Browser RAF is separately limited near1Hz outside the bounded burst, so these GPU timestamps are NOT foreground FPS. Ordinary Earth/Orbit and native ownership acceptance remain open. Same-tab return to menu after full readiness completed without an error.
- Space comparison COMPLETE: ON13.467648ms/p9513.893632ms versus OFF11.862016ms/p9512.320768ms. Producer1.310720ms adds avoidable work here; Trace1.835008ms, Direct1.966080ms and Atmosphere0.720896ms are equal. This is a13.54% GPU regression in this planet-filled view, NOT a universal speedup. ON used app.0a6c82af5e, OFF app.48173cac46 after the foreground-photo fix; both use the same physical render equations/options, and detail is inactive at5998km. Source/host differs, so retain this limitation with the otherwise identical unaffected pass timings. Raw space-on/off.json/jpg; errors[] and no query truncation.
- Space static ROI[0,180,870,850]:2218500 RGB components,mean absolute error0.000598603,max6. Bright coast/sea speckles exist in BOTH images; not a new LUT regression and not resolved by this candidate. The regional comparison is not full planetary quality acceptance.

## Bounded Diagnostic Scheduler
`gpuBurst=1` requires existing local precision QA plus framePerf. Browser host
schedules at most240 frames and awaits GPU completion between them; it cannot
submit an unbounded queue. The fence is registered in a microtask after the
current synchronous render submission. Closing the scene stops the chain.
The final DOM `#gpuBurstReport` freezes the actual timing window before normal
RAF resumes. This diagnostic does not alter ordinary/public scheduling or
browser protection. Tests: `node --test tests/gpu-burst-qa.test.mjs`.

## Demo Admission
Do not promote on smaller source, faster prepare alone or compilation alone.
Require same-view full-ready baseline/candidate total GPU cost including the
producer, image/error checks, ordinary Earth/Orbit sky quality and native
ownership acceptance before claiming parity. No new broad rendering experiment
is needed before closing this paired comparison. Three-day demo takes priority
over further architecture expansion; keep unaccepted candidates default-off.

Global default promotion is REJECTED by the completed space comparison. A future
admission policy must account for actual sky-consumer demand; scene name or
whole-frame compile size alone is not sufficient for a freely moving camera.
Do not repeat these terminal A/B runs. No rendering candidate was deployed with
the separate accepted foreground-imagery release4543ef29.
