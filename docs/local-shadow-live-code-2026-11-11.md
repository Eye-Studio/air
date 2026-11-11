# Local Lighting Dead-Source Cleanup

Candidate codex/local-shadow-live-code, parentce72912ec. Only explicit local
shadow specializer changes: after method folding, recognize the exact unused
groundSurface declaration/character block inside shadeLocalInternal, require
no remaining identifier references, remove it, then dependency-prune as usual.
Drift or a live reference rejects; absent function/computation is a no-op.
Canonical builders/defaults, pos, live lighting arithmetic/order and layouts
are unchanged. No fewer samples, approximation or emitter splitting.

Actual dry/wet Direct/Specular method3 sources each lose680bytes, including
heightAboveGravityBody; no larger terrain dependency closure disappears.
This may improve source/compiler hygiene but does not establish a runtime gain
or explain the prior all-method Specular P95 failure.

Coordinator reran24focused source/lifecycle tests, allPASS.20Naga modules cover
Direct/Specular x dry/wet x methods0/.5/2/2.5/3, allPASS. Specializer hash
4fd83c19db376e5a901d2dde6968c14ce3d3271e4819e1e26fd514777e3a7af9.
Naga is not pipeline/GPU acceptance. Matrix source/logs at
.air-agents/local-shadow-live-code-naga-20261111 until archived.

## GPU Protocol

Use the existing frozen all-method Lab protocol unchanged: same generic
reference, complete changed checkout, methods3/0/2/2.5 x two94800triangle poses,
ABBAAB84measured/role/state,48byte-exactRGBA images and per-state medianANDP95
<=1.05. No recurring timed allocations/uploads, all resources released/no GPU
errors. This is a changed-source candidate, not retry of ce729's failed result.
Do not retune thresholds, pool away failing states or claim old failures fixed
from source/Naga success. Wet full-frame/ordinary browser/Earth/native remain open.

## Result: Source Cleanup Passed, Cost Gate Failed

Candidate02eb36aaa pushed separately; parent/default renderer untouched.
Owner25536/session24581 TERMINAL0/32.504s. All48RGBA images byte-exact, actor/
shadow witnesses unchanged,183resources released/no errors or warnings, no
recurring timed allocations/uploads. All median ratios<=1.0. Method2pose1 P95
3.670016->3.932160ms (+7.14286%) and2.5pose0 3.801088->4.128768ms (+8.62069%)
FAIL5%. No default promotion, no unchanged retry. The previous hard-mode failed
tail disappearing does not prove its cause was fixed; failure moved states.
This cleanup is not sufficient to solve the runtime cost gate. Next obtain
execution/scheduling attribution rather than another text-only variation.

Archive6560696B SHA3c9db3194d4beb668a92d38cf742e2360b2e93518b07724f6183aed3efc5704b
at docs/evidence/local-shadow-live-code-20261111 includes full raw RHI records
plus all20Naga sources/logs. Independent test authenticates source hashes and
actual renderer helper provenance, recomputes all frames/cost and explicitly
expects performanceAccepted=false. Original failures remain separately retained.
