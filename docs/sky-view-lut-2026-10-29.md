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
- Paired baseline is still pending; this number alone is NOT accepted speedup. Browser RAF is separately limited near1Hz outside the burst, so it is NOT a foreground FPS result.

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
