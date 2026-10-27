# Cooperative Clear-Air Quadrature

## Status And Scope

Shared kernel/prototype, NOT enabled in the ordinary game. The full platform,
geography, optics, water and performance goal remains active. Main/public is
still7ed5a94c; no release or Telegram notification was sent for this candidate.

Revalidated ordinary local09aaf7b5: trace13.720s, directPrepare263.819s,
atmosphere111.885s and glassPrepare195.550s. Stage durations are recorded in
`evidence/atmosphere-cooperative-2026-10-27/ordinary-compilation.json`.
The actual Alps scene reaches atmosphere ready, camera point3032/696 and five
ESA LOD12layers. Image remains soft/blocky; DOF/FOV differ from the earlier
public capture, so this is NOT a matched quality A/B. Automated1Hz is NOT FPS.
Exited normally to the existing menu to stop admission of later optional
compilers; no browser restart, new tab, server or native window.

## Implementation And Invariants

`shaders/webgpu/ray-atmosphere-cooperative.js` builds from the actual canonical
`ray-atmosphere.js` equations through fail-closed unique fragments/function
ranges. Old factories/default emitted atmosphere modules remain unchanged.
No separately maintained density, phase, extinction or solar-unit formulas.
Mutation tests prove coefficient, source and alpha changes reach the new path.

The old12-step integration nests a complete terrain solar query at each step.
The new64-lane workgroup has four independent view rays and16lanes per ray:
one lane resolves sky/body clipping;12lanes each perform ONE solar query and
the existing four-sample unoccluded optical depth. Ordered reduction retains
the original12-sample accumulation order and full RGB transmission products.
Two barriers are unconditional, including tail groups/disabled/skipped pixels.
Intermediate optics are workgroup-local, not a twelve-layer frame buffer.

Query protocol: xyz is the view ray; w>0 is an already-resolved opaque endpoint,
w=-1/0 retains sky/body clipping, w=-2 explicitly skips the segment (rings).
Do not apply this resolved-primary protocol to arbitrary secondary/wet paths.

`createAtmosphereCooperativeSegmentPassWGSL(base, capabilities)` requires an
explicit dry-world capability contract and derives an actual shared
Pro G-buffer module: `proPixelCoord` owns stereo/view offsets, full-precision
`loadPrimaryHit` supplies endpoint/ring flags, binding18 retains real relief.
The prototype writes ONLY scattering RGB/opacity into fxColor. It is NOT a
final composited scene and must not replace atmosphereMain in the host graph.
Dispatch uses X=ceil(viewWidth/4), Y=ceil(ceil(viewWidth*viewHeight/4)/X).
The callback supplies X for linear indexing across the2Dgrid. A single giant
Xdispatch exceeds device limits at ordinary resolutions; it is not supported.
This is neither a conventional8x8pixel dispatch nor one group per pixel.
`getAtmosphereCooperativeDispatch` owns host arithmetic and rejects index/
device-limit overflow. Small-grid coverage tests plus FullHD/4K/8192dimension
checks guard the protocol; GPU controls dispatch2x3groups with tail lanes.

Native exporter writes `atmosphere-segment-cooperative.wgsl`; native/build.rs
parses/validates it with Naga and asserts16x4x1entry/binding18. There is no
native frame scheduling or new browser game capability switch yet.

## Executed Evidence

- Controlled GPU18cases/72components: canonical integrator vs cooperative,
  varying density/illumination, blocked sun, no air, invalid ranges, resolved
  endpoints, sky clips, partial group and skipped ring. Final values/counts
  match exactly, errors[]; the earlier17case run max absolute difference2.98e-8.
  Deliberately dropping solar shadows changes six components. The final tiny
  controlled kernel compile42.6ms legacy/67.5ms cooperative is NOT a compile
  win; only the separate actual-terrain module experiment improved its cost.
- Actual GLO-30/ETOPO source and RHI binding18,18view rays/72components:
  exactly equal values and query counts; errors[]. Lost-scattering mutation
  changes39components. Final isolated module compilation20.8575s legacy vs
  11.4125s cooperative; initial17case20.9082s vs11.4711s. These are observed
  module samples, NOT whole startup, GPU frame duration or a universal speedup.
- Full Node2035total/2020PASS/15skip/0fail37.521s; focused source tests include
  missing/duplicate fragment rejection, historical-factory identity, formulas,
  unconditional barriers and portable G-buffer callback selection.
- Final2Ddispatcher: Node2036total/2021PASS/15skip/0fail42.010s; real18ray/
  72component GPU output/counts exactly equal, errors[],39mutant components.
  Observed module samples11.4465s cooperative/25.4833s legacy while Node tests
  also ran; do not treat this noisy pair as a controlled compiler benchmark.
  Final controlled2Dpass also exact/errors[]/six lost-shadow mutant components.
- Native Cargo/Naga passes with52existing warnings. This is shader validation,
  not a native pipeline execution, image, VR or Metal acceptance.

Reproduce: `node tools/stage-atmosphere-cooperative-qa.mjs`, existing trusted
HTTPS `/tests/atmosphere-cooperative-gpu.html`, then `?real=1`. The stager reuses
point/ETOPO QA assets; it creates no server. Do not reload while compiling.

Cursor job3c3cf6b3 timed out151.174s without a final report; it left the scoped
builder test draft. Coordinator reviewed/integrated it, added portable/alpha
checks and executed tests. No paid retry or invented worker runtime acceptance.
GPU compilation caught reserved WGSL `active`; renamed before final acceptance.

## Next Integration Gates

Compose clear-air sky/surface/glow from this result without reintroducing the
old nested integration closure. Preserve pre-glow RGBA16F primary-sky rounding,
known-hit clipping, water/ring policy and the current physical solar equations.
Separate clouds by actual scene capability/lazy stage; do not silently disable
clouds/water, compile their heavy closures when unused, or move them wholesale
to another large module. Keep secondary sky/DOF/transmission semantics distinct.
Wire shared stage metadata, resource lifetimes, stereo dispatch and browser/
native scheduling together, then check real full-ready image, console, total
cold startup and foreground GPU time before promoting to main.
