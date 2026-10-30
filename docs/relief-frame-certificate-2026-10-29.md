# Per-View Relief Header Certificate

## Shared Method
Opt-in `reliefFrame=true` uses the unused `SkyFrame.visibility.z` in the
existing32B per-view buffer. The producer executes canonical
`globalReliefHeaderOk()` against the SAME immutable binding18 generation as
the consumers. Later stages read the certificate instead of revalidating the
entire v1-v4 descriptor tree at every enabled query. No CPU-trusted boolean,
private invocation cache, ray/root/height/normal cache, extra storage slot or
new32B ABI is introduced. This is NOT the rejected invocation-private candidate.

`shaders/webgpu/ray-sky-frame.js` guards canonical producer/header policy and
the exact enabled wrapper. Manifest applies the consumer replacement BEFORE
stage closure pruning; Trace receives uniform19 even though it has no sky
chunk. Existing sky consumers reuse the same declaration. Passes without a
relief query remain unchanged. Header validation disappears from the selected
consumer closure, not from the producer. False/default emission is unchanged.

Browser opt-in requires loopback precision QA, framePerf, actual global relief,
dry world and non-cooperative atmosphere. RHI/manifest reject malformed or
incompatible capabilities. Default/public/native admission stays unchanged.
Existing per-view uniform identity, generation registrations, pre-upload reuse
guard, earlier producer pass, late consumers and queue-drained destruction are
reused. Cloud banks reuse the producer; no additional asynchronous owner.

## Executed Verification
- Final full Node suite2327PASS/23skip/2350total,0fail,48.622s; optional Naga checks run separately below. Default Pro assembly remains unchanged/passes.
- Builder8PASS with actual Naga producer/consumer validation.
- Integration4PASS with actual Naga clear/cloud selected modules and numeric modules; host/capability/lifecycle tests pass. Tests distinguish shader validation from GPU execution.
- Real GPU fixture:10 real overview/fine/v2-dual-fine/v3-point/v3-dual-parent/v4-dual and invalid/recovery transitions, two alternating view slots,2560 branch comparisons. Explicit version assertions avoid mistaking a v1 parent for v2 coverage. Exactly1 producer header check plus256 oracle checks per view, zero cached checks; all32B fields preserved, errors0.
- Omitted producer fails on first valid overview; deliberately stale certificate fails on disabled view. Raw outputs: `evidence/relief-frame-2026-10-29/gpu-{pass,omit,stale}.txt`.
- Fixture uses the actual certificate factory/canonical validator with real stored packets and controlled external solar inputs. It is NOT physical solar transport, full-frame timing, or native scheduling acceptance.

## Reproduce
`AIR_WGSL_VALIDATOR=native/target/debug/wgsl-validate.exe node --test tests/relief-frame-builder.test.mjs tests/relief-frame-integration.test.mjs`

`node tools/relief-frame-fixture.mjs --stage` stages existing assets and the
small GPU gate into existing dist; never starts a server or browser. Use the
existing HTTPS server at `/tests/relief-frame-gpu.html`, then `?omit=1` and
`?stale=1` negative controls. Normal build replaces this QA overlay.

## Open Acceptance
The real full-game ON run completed on RTX3060Ti with app.6c96eeb02d at
1577x1221, four prepared WorldCover layers, GLO30/Jolt and demanded reflection/
atmosphere readiness. Scoped current-bundle console errors were empty. The
manual240-frame burst retained120 samples: total GPU median54.263808ms,
p9554.919168ms, including producer0.065536ms; Prepare25.88672ms and atmosphere
10.616832ms. P0/1905MHz graphics/7001MHz memory were captured DURING the burst.
Raw candidate-full-ready.*, candidate-burst.json, candidate-errors.json,
candidate-compile-events.json and candidate-clocks.txt live in the evidence
directory. This is NOT foreground FPS or visual equivalence acceptance.

Startup is still unacceptable for the demo: recorded compile events span
03:20:08..03:33:39Z; GlassPrepare212.403s, GlassSolar136.326s and SpecularSolar
137.397s remain expensive. No compilation-speed improvement is claimed.
Matched OFF run of the SAME bundle/current data is now TERMINAL: GPU median
56.229888ms/p9556.9606144,120 samples after240 bounded frames, P0/1905/7001
captured during the burst. Both views installed four photo layers and matched
1577x1221; decoded static scene ROI0,180,850x860 has2193000identical8-bit JPEG
channels. This is limited static-image evidence, not linear HDR/full-image proof.
ON saves1.96608ms/3.50% in this pair, NOT a demo-class FPS fix. Full startup
still takes minutes on both. No ordinary/native/default promotion is accepted;
keep OFF rather than expand the demo's host/resource scope for this small gain.
The baseline is closed and returned to menu; do not repeat this pair.

Full scene layout/image/paired GPU observation exists as scoped above; ordinary
scene variety, native scheduling and robust startup/performance benefit remain
open, not implied by the small fixed-view saving.
Native per-view host activation remains separate. Never promote from smaller
source, isolated branch agreement or passing Naga alone. This candidate is
default-OFF and has not been deployed.

For controlled clock capture use existing `gpuBurst=1&gpuBurstStart=manual`
with local QA/framePerf. The button only arms the existing render chain, never
adds a RAF/timer or renders synchronously. After all stages are ready, click it,
capture NVIDIA clocks during the bounded240 frames, then save the frozen report.
This avoids missing the ON clock while an automatic burst finishes unobserved.

Bounded Codex shader worker Chandrasekhar owned factory/builder tests;
coordinator reviewed, integrated host/manifest and executed GPU controls.
Worker completed/closed; no automatic paid Cursor retry after earlier timeout.
