# Combined Local-Shadow Full RHI Protocol

Candidate ce72912ec uses the shared source specializer and opt-in method3 bank.
The QA driver loads that complete checkout, never overlays root renderer code.
It loads the extra IIFE explicitly into the same VM and records provenance.
Default/reference options remain null. No split local-emitter dispatches or
auxiliary shadow-query/batch arena is enabled for either role.

The first gate is dry Lab analytic method3 only: full94800triangle astronaut,
two distinct skeletal poses/BVH packets, actual lab/character textures, two line
lights and a QA mirror. Actor-on/off and shadow-on/off must show positive pixel
differences. Six ABBAAB cohorts retain40frames/state/role occurrence, first12
warm frames excluded, giving84measured samples per role/pose. Complete final
RGBA images must be byte-exact across all cohorts. Complete-frame median AND
P95 candidate/reference must each be <=1.05 in both poses; do not retune after
the run. No timed recurring resource allocations/uploads; all owned resources
must be released and no GPU errors/warnings permitted.

The method is configured initially, so this gate does not replace GPU tests of
runtime setting transitions, wet transport, Earth/Rocket or native/mobile. It
also does not establish ordinary browser FPS, cold-cache startup or production
delivery. A failed cost gate must remain a failed result, not waived by exact
images or a fast isolated shader compilation.

## Actual Result

Owner29324 terminal0/17.108s. Actual complete Lab RHI on the RTX3060Ti passed
all12RGBA comparisons byte-exact, two full astronaut poses. Actor witness107969
changed pixels, mesh-shadow witness135401. Median reference/candidate is
4.063232/4.063232ms pose0 and4.128768/4.128768ms pose1. P95 is
4.653056/4.128768ms and4.653056/4.653056ms respectively. Both <=1.05 gates pass;
this is no regression, not claimed whole-engine FPS improvement. No recurring
timed buffers/textures/external uploads.147owned resources released, no errors
or warnings. Image visually inspected; this frozen view remains dark and does
not resolve unrelated lighting complaints by itself.

Archive3291354B SHA35f8ef10160e04a20015ab89f2729aa5dbb3805d8d5626853d92e6e04cfa07ed
at docs/evidence/local-shadow-full-rhi-20261111. Verifier recomputes raw final
images, per-frame uniforms, actual resource cleanup, all-state median/P95 and
positive image witnesses. Negative tests reject corrupted images and retain
performance failure even when images match. No ordinary browser/wet/native/
mobile or runtime-setting GPU acceptance. Candidate remains opt-in/off.

## All-Method Transition Protocol

AIR_LOCAL_SHADOW_ALL_METHODS=1 uses methods3,0,2,2.5 and both poses:8states,
48complete cohort images,84measured samples per role/state. Every candidate
setting is requested through actual beginFrame. Wait outside timed frames until
the target is prepared, then publish via another real frame and assert active
method before starting warmup/timing. No active-frame busy rendering during CPU
driver compilation. Reference retains generic source. Complete-image byte
equality and per-state median ANDP95 <=1.05 remain mandatory; no post-run tuning.
This extends GPU setting-transition coverage, not water/Earth/Rocket acceptance.

## All-Method Result: Cost Gate Failed

Owner14056 TERMINAL0/31.397s. All48finalRGBA images byte-exact across methods
3,0,2,2.5/two poses, actual requested/prepared/published setting changes.
183resources destroyed/no live resources, no GPU errors/warnings, no recurring
timed allocation/upload. Median ratios are1 except2.5pose0=1.01852, all<=1.05.
However hard0pose0 P95 2.424832->2.752512ms (+13.5135%) and method2pose1
3.670016->3.932160ms (+7.14286%) FAIL the frozen5% gate. Candidate remains OFF;
exact images and unchanged medians do not waive tails. No unchanged rerun.

Pass attribution: hard0pose0 Specular P95 1.114112->1.376256ms, while Trace,
Direct and Output P95 unchanged. Method2pose1 Specular median1.376256->1.441792,
P95 same1.441792; Direct median improves1.703936->1.638400/P95 unchanged.
This localizes investigation but does not prove the cause of tails or qualify
promotion. Next inspect Specular compiled variant work/scheduling, not more
identical timing runs. Ordinary browser/Earth/Rocket/native gates remain open.

Archive5936760B SHA94610a64a424ffffb7d1f881919755df501c88123151bfc2ef9a8d6f6b2d833e
at docs/evidence/local-shadow-all-methods-rhi-20261111. Independent raw verifier
recomputes all48images, uniforms,84samples/role/state, sources/pins, cleanup and
both failures. Tracked test explicitly expects performanceAccepted=false.
