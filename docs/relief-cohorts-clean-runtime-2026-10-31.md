# Clean Relief Cohort Runtime

## Provenance

Previous turn was progress: shared source and transactional host implementation
plus 2937 research tests, web build/native check, private checkpoint 2e0d6b38.
This successor isolates those changes onto frozen c2ce rather than publishing
the long research tree.

Clean candidate: fccf32f8dd2040c8c96bd116c8fa89870531eee1, pushed to
`codex/relief-cohorts-candidate-20261031`. Ordinary ROOT HEAD/index preserved.
2189 nonasset source blobs independently verified against the candidate tree.
Pre-existing point-summary buffer expansion and camera-probe/QA/localization
changes are excluded. Source capability remains opt-in; default remains full.

Initial clean full-suite run found one stale host fixture missing the newly read
globalReliefPayload binding. Added the binding without relaxing its assertions,
then froze a successor revision. Final clean suite: 2614 passed, zero failed,
one skipped, 54.465s, actual Naga executable supplied. Build: 114.3s, explicit
AIR_BUILD_REVISION equals the frozen candidate, dirty=false.

Bundles: app.25c6438f9f.js, character.110394ee07.js, styles.be87a848e6.css.
Five hashed bundles and separate QA HTML staged via existing HTTPS4173 server,
without replacing root build-info/assets or ordinary game route. Staging receipt:
`.air-agents/relief-cohorts-stage.json`. Frozen source receipt:
`.air-agents/relief-cohorts-main.json`. Tests/build logs are in its target folder.

## Ordinary Orbit Observation

Existing Chrome3/replayTab reused; previously in menu with no live compiler.
Navigated to `/ground/relief-cohorts-runtime.html?framePerf=1&progressiveCore=1&lazyPrimaryTransmission=1&reliefSourceCohorts=1&primaryHitProbe=1`.
Entered Orbit using the ordinary menu, not a precision scene override.

Separate QA observer wraps public RHI preparation/commit/frame/disposal calls;
does not modify packets, source, rendering or scheduling. Frozen transactions
are copied into forwarding method wrappers rather than proxied incompatibly.
One dedicated observer passthrough/frozen-transaction test passes. Evidence is
rendered in DOM `reliefCohortEvidence`, not read from hidden application state.

Observed page-relative events: create overview-v1 at9464ms; RHI created13824.7ms;
initial v1/no-fine/no-point prepare14266.3ms and explicit packet commit14329ms.
Fine packet prepare at15276ms has version1/fine2332816/point0. Current source
remains overview-v1/requested full/state compiling; no premature packet commit.
75 real submitted frames, zero generated frames, observer errors empty at that
checkpoint. Scoped console errors empty. Preview transitions to canonical core;
original Glass remains visibly marked compiling/temporarily opaque.

Partial compile logs include first directPrepare3.616s, atmosphere2.440s,
directSolarVisibility2.366s, directCompose ready04:26:07.547Z; later full-bank
directPrepare37.214s. These are one warm/cache-uncontrolled run, not cold A/B.

Image and DOM capture: `docs/evidence/planet-regression-isolation-2026-10-30/relief-cohorts-orbit-pending.png`
and `relief-cohorts-orbit-pending.json`. Pending image is grey opaque shell,
NOT final glass/lighting quality acceptance. RAF remains approximately1Hz despite
reported visible/focused, so this capture is not foreground FPS evidence.

Independent Codex review found no concrete stale-publication or full-to-overview
cloud downgrade defect in the reviewed new initial/bank paths; no runtime claim.

## Open Gates

### Concrete Scheduling Finding

Observed interleaving is now an actual next-action input, not speculation:
overview GlassPrepare8.220s was followed by full DirectPrepare37.214s while the
visible Glass family remained incomplete. Overview Glass eventually published
by04:28:45Z. Full SpecularSolar later took97.582s, then full GlassPrepare70.529s.
Existing `whenCorePrepared()` admits speculative full work before the complete
currently-visible reflection/transmission families finish.

Independent bounded decomposition recommends an admission fence OUTSIDE
compilerTail, checked before each not-started full-cohort leaf. It must track
whole active families, not just a currently queued leaf; wait for the first actual
all-view transmission observation outcome, with unknown/error still requesting
original Glass. Recheck new visible demand after each background leaf. Never hold
the sole compiler slot while awaiting this fence. Abort/stop must release waiters;
sustained visible demand needs an explicit queued state, not hidden starvation.
Cannot preempt a driver compile already started. This proposal is NOT implemented
or measured yet; finish the same current runtime before replacing its source.

Actual mono primary probe serial335: 788x559/440492pixels, valid440492,
unknown0, Ring426182, character12661, ordinary1649; it does not certify secondary
transmission or stereo. Overview-glass-ready image saved separately. Current GPU
P5/645MHz/2% and ~1Hz RAF make these observations unsuitable as foreground FPS.

The mono publication/menu witness below is complete. Remaining gates: all-eye
history witness, generated-frame and stereo transition checks, final visual
quality and actual cost comparison. Native current clean runtime and production
delivery remain unverified. Public runtime unchanged. Original full goal active.

## Completed Mono Publication Witness

Same document/compiler finished; no restart/retry or packet suppression.
Full source preparation resolved at561459.7ms; fine packet explicitly committed
at561776.3ms. Source status then full/requested full/ready/error null. The prior
overview packet remained active until this real-frame publication. Last capture
has725 real frames/zero generated frames/observer errors empty. This verifies
ordinary mono upgrade mechanics, not stereo/generated-frame correctness or FPS.

Final full Glass stages: Prepare70.529s, Expand11.352s, Lighting27.264s,
Solar100.906s, Compose29.135s. Complete full preparation took546.184s from the
fine-packet preparation request: still unacceptable. No cold-cache A/B claim.
Source callback resolved before later explicit frame commit (~316.6ms apart),
which is the intended boundary rather than compiler-callback publication.

Image `relief-cohorts-orbit-full-ready.png`, events/perf/probe
`relief-cohorts-orbit-complete-events.json`, console
`relief-cohorts-orbit-console.json` saved in the same evidence directory. The
full-ready image shows transmitted Earth/stars through the shell rather than
opaque grey fallback. Not a general lighting/HDR/art acceptance. No scoped
console errors were observed; source import retains two FBX warnings.

Settings opened and closed without a hang. Returned to ordinary menu using its
button. Same observer records dispose692683ms/disposed692686ms, realFrames726,
errors empty; ordinary scene panels removed, exit status empty. RHI retirement
completed, not a claim that a shared cached GPU device was destroyed. Browser is
left in menu with no active scene/compiler. The performance regression is NOT fixed;
the concrete scheduling finding above is next implementation work.

Clean offline native cargo check also passed18.74s/52warnings, same shared
assembly/Naga path. This is not native GPU execution or browser/native parity.
All shell jobs terminal; existing HTTPS server22468 remains. No production deploy.
