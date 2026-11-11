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
