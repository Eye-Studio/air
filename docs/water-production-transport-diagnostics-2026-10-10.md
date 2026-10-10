# Production Water Transport Diagnostics

## Scope

Candidate only in codex/perf-web-release-20261010, after public50c and docs-only
f07ea21. Public Lake remains noisy/banded; this is diagnosis, not a water fix.
No waves, intersections, Fresnel/Snell, attenuation, geometry or sample counts
changed. No production deployment/native parity/performance claim.

Independent Codex Euler source review01a12562-8b1e-7c83-83a4-33d0af0bf270
completed/closed on clean selected f07ea21, not primary WIP. Findings:
- Initial/child launch uses direction*1e-5 without enforcing requested medium;
  surface root admission allows up to0.0005 ray meters error. A locally flat
  point0.0002m above an interface, downward ray with inWater=true, can remain
  above after launch. Executed shared-JS counterexample now produces positive
  SKY reflection weight after an already-accounted water leg. This is a current
  defect witness, not intended physical behavior or observed Lake incidence.
- intersectWaterSurface returns -1 for both exhausted search and real miss.
  An air secondary with no opaque hit can then receive SKY. Static information
  loss confirmed; attribution to noisy public pixels remains unverified.
- Positive EXHAUSTED/UNSUPPORTED descendant weights contribute black. Bounded
  truncation loses energy, not amplifies it. No duplicated Fresnel or invalid
  terminal-as-sky consumer fallback was found in the reviewed consumers.
The prior Cursor audit timed out/no final result; it is not accepted evidence.

## Candidate Method

engine/water/gpu-packet.js uses formerly reserved header word2 for validated
diagnosticMode0/1/2. Defaults/disabled packets remain0; all other31words and
128B binding unchanged. Native existing packets therefore remain ordinary.
env/browser/app.js exposes controls only for local precisionQA lake-surface
or lake-underwater. Buttons show aria-pressed and a textual active mode.
Ordinary gameplay does not copy bodies for diagnostics or expose the panel.

shaders/webgpu/ray-direct-transport-builder.js branches only inside modeWater
and only when word2>0.5. Geometry/lighting stages still execute unchanged.
- Terminal status: OPAQUE green, SKY cyan/blue, EXHAUSTED orange,
  UNSUPPORTED magenta, INACTIVE black. Sum uses actual primary Fresnel and
  descendant weights, so mixed colors are mixed paths, not independent counts.
- Launch medium: recompute original two interface directions using the shared
  dielectric helper, then evaluate the signed wave residual at the actual
  direction*WATER_SEC_BIAS launch. Red=wrong transmission side, blue=wrong
  reflection side, green=both on requested sides. Zero residual is marked
  ambiguous/wrong. This sign witness does not correct/reject the ray.
Post/atmosphere may transform displayed colors; no exact palette RGB claim.
No record/status ABI or tiled dispatch order change (816B direct record).

## Verification And Remaining Gate

tests/water-transport-diagnostics.test.mjs exercises real packet defaults,
mode-only mutation, invalid-mode rejection, water-first guards, actual weight/
status source routes, local-only checked-state UI and the shared-JS launch defect
witness. Initial focused11/full875PASS, then added witness6testPASS/full876PASS.
Assembly checks11passes; npm build app.1d30eda7ab.js/character.c320362b97.js.
First full run caught a pre-existing call-order source contract in the character
QA test; setup order repaired, full rerun passed. This was not shader failure.

Same IAB18 now loads this actual local app at
http://127.0.0.1:4188/?qa=lake-surface&framePerf=1&gpuPassPerf=1.
Actual directCompose compiled229ms, full reflection/indirect/atmosphere warmup
completed (last atmosphere READY10:47:30.758Z), all normal groups n120; errors[].
Shaded -> terminal-status -> launch-medium -> shaded executed through checked
UI without shader rebuild or geometry changes. Actual launch image contains
extensive blue/reflection-side failures and some red/transmission-side regions;
most foreground water is green. This confirms wrong-side launch occurs in the
real selected scene, not just the JS counterexample. It does NOT prove that all
white noise/banding is caused solely by this defect or classify exhausted search
separately from genuine miss. Status image has mixed terminal colors and orange
regions; no raw numeric pixel census or full radiance conservation claim.

Returned shaded rolling GPU10.91/p9511.34ms,CPU9.10/p959.61,packet4.30ms,
present11.90/p9512.71; diagnostic workload, not a speedup/M4/100Hz claim.
Jolt terrain active/waits0. Evidence in main cpu-refit-fused-20261010 folder:
water-diag-shaded.png,-status.png,-launch.png,-shaded-return.png/txt,-logs.json.
Fix next: one consistent interface/launch/known-medium contract accounting for
root uncertainty and representable f32 displacement, initial AND child rays.
Keep geometry, wave derivatives, optics and attenuation intact; validate sign
witness and images before promotion. Do not blindly increase a bias, turn unknown
intersections into sky/black, or lower realism to conceal the symptom.
