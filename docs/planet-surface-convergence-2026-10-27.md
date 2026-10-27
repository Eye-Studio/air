# Planet Surface Convergence And Default Activation

## Diagnosis

The ordinary Andes200km view still had black peripheral fragments after the
camera normal-stencil correction. They persisted with atmosphere, shadows,
temporal blend, motion blur, bloom, lens artifacts, AA and reconstruction off.
Original settings were restored through the visible UI afterwards. Baseline
and no-atmosphere/no-shadow captures are in
`docs/evidence/planet-surface-2026-10-27/`.

The earlier oblique fixture was too narrow: canonical70degree/9x9 rays did
not exercise the whole game view. `proScreenUv` spans half-NDC[-.5,.5] and
`proCameraRay` multiplies that by tan(FOV/2). The UI FOV was120degrees.
The widened fixture now explicitly distinguishes production half-NDC from
canonical full-NDC; do not silently change the camera projection to make a
test pass. Its existing effective-FOV convention is a separate optics issue.

With the exact production projection/65x65 rays, the old96-step conservative
algorithm misses35/4225 real ETOPO intersections (negative-control report
`frame-96-conservative-fail.txt`). The independent f64 oracle finds them.
Canonical full-NDC120degrees is a stronger stress test:2045misses at96steps,
11misses at192steps; it is NOT the original game's actual projection.

## Shared Fix

`shaders/webgpu/global-relief.js` uses a192-field-evaluation bound and1.5x
over-relaxation with an exclusion-ball overlap certificate. For signed field
values f0/f1 and Lipschitz L, an enlarged segment is accepted only if the
signs match and abs(f0)+abs(f1)>L*rayLength*segmentLength, including a safety
margin. Otherwise it retries the original abs(f)/(L*rayLength) step from
the last certified point. Never accept an enlarged sign-change bracket: it
could have skipped an earlier thin surface. Inside-to-outside exits use the
same rule. There is still exactly ONE field call in the loop body; retry uses
the next iteration, avoiding another inlined field call in every shader.
No extra pass, texture, binding, fabricated sphere fallback or inflated ground.

Primary reference: [Keinert et al., Enhanced Sphere Tracing (2014)](https://diglib.eg.org/items/8ea5fa60-fe2f-4fef-8fd0-3783cb3200f0).
Only the safe enlarged-step idea is used, not their approximate screen-space
fallback point selection. Keep nearest-surface correctness distinct from
approximate image convergence.

Actual4225GPU production-projection rays now all hit; maximum ray error
1.775339m vs independent f64 roots. Report `frame-certified-pass.txt` includes
shared WGSL hash. Existing geometric field/normal/disabled/transaction gates
still apply. This is NOT a whole-frame speed measurement or proof for all
possible grazing rays. Wider canonical stress remains separate.

`tests/global-relief-relaxation.test.mjs` executes the actual WGSL loop body
as scalar JS with geometry ports. A thin first obstacle/two-root negative
mutation proves that removing the certificate can skip the first surface.
Inside exits, bounded misses and a grazing flat-field convergence case pass.
The latter uses fewer field evaluations than a converged384-step conservative
control; it is NOT a GPU/FPS speedup claim. Float32/geometry remain GPU gates.

## Ordinary Earth Policy

`env/browser/scene-location.js:reliefPolicy` enables global plus fine relief
for normal Earth (house/balls), without URL switches. The app uses that same
policy for initial source/mesh/Jolt, dynamic actor/camera streaming, RHI
capacity/shader selection and status. URL globalRelief=0/fineRelief=0 remain
explicit diagnostic opt-outs. Geographic actor starts now work without
requiring globalRelief=1 when default Earth relief is active.

Lab always excludes relief. Orbit/lake/rocket defaults are unchanged: their
collision/basin/launch integration is a separate gate, not a reason to claim
they now have complete geography. This candidate still does not satisfy the
full planet/all-platform requirement. Fine-pole topology, native fine/photo
consumers, screen-footprint LOD and finer-than500m source quality remain open.

## Acceptance State

Cursor read-only review `relief-artifact-review-20261027-v1-52f78509` timed out
after181.201s with no report or changes. No paid retry. The diagnosis and fix
above were implemented/verified by the coordinator, not attributed to it.

Targeted loop/location/RHI-admission/teardown tests pass; offline native Naga
check passes. Full Node1693passed/15skipped/1708total. Clean37590220 build
and ordinary Alps/Andes image checked: former peripheral black fragments are
absent and current-build console errors empty. Default Sahara Earth reaches
all-ready/Jolt/no waits/NASA4of4 but starts inside a dark authored house, so
whole-image acceptance remains open. Follow-up scalar query checks and
lighting diagnosis: docs/planet-distance-query-2026-10-27.md.
Do not call source assembly, clean build or GPU point checks a visual
or foreground-performance pass. Main remains75e6bb67 until release acceptance.

The existing automatic browser session runs RAF near1Hz while GPU is P8/
210MHz/405MHz; foreground performance is not measurable from that rolling
number. It does not excuse the independent ray convergence bug. Native window
31248 and HTTPS server15260 were preserved; no extra server/visible terminal.
