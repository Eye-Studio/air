# Relief Ray Classifier

## Frozen Protocol

Classify a complete bounded ray using the current composed-field interval query.
Clear requires positive coverage of the whole original interval, with no gaps.
A strictly negative interval is an occupancy witness, not a certified first root.
Unknown domains and zero-contact intervals subdivide; budget, depth, min-span or
unsplittable times retain unknown. No original capped miss is a reference oracle.

Start with all273retained actual rays and496B UBO. Traverse their captured
clipped planet interval (record row2), retaining requested minT/maxT separately.
The original caller maxT is1e12, not the planet interval's ~275km endpoint; no
classification of that entire requested range follows. Fixed
resource policy:128queries/ray, minSpan0.25m, maxDepth32. Keep all leaves and
unvisited budget intervals, not just final labels. Stationary inside/outside
controls and a descending30km surface-crossing control must discriminate.
No query result or budget exhaustion becomes a forced miss.

This CPU experiment attributes coverage limitations of the operation model.
It does not execute GPU traversal, measure game FPS or prove a GPU/compiler
visibility certificate. The actual signed-field GPU samples remain a separate
qualification. Existing production/defaults/caps/geometry remain unchanged.

## Result

First preflight owner1980 exited1 before traversal: raw requested maxT is1e12,
outside the model's admitted segment range. The record parser was corrected to
use the captured clipped interval in row2, while retaining requested bounds.
This is not clipping to an arbitrary smaller test; the original renderer's
recorded interval is used exactly. Failed owner/stdout/stderr remain archived.

Corrected owner26704 terminated0/2583.7617ms; traversal loop2384.9041ms onCPU.
All273real rays remain UNKNOWN at the fixed128-query budget (34944queries).
No completed clear or blocked classification was obtained for those real rays.
Inside/outside controls take1query each; descending crossing is blocked after30,
without certifying a first root or claiming the unknown prefix is empty.
Blocked early returns intentionally omit pending stack intervals after a negative
witness. Their leaves are NOT complete coverage traces: the crossing control's
retained trace ends at20004.27246 although its input ends at30000. Only clear and
unknown outcomes retain complete coverage. A regression test fixes this contract.

Unknown leaves include277parent-sign-domain failures and3463unvisited budget
intervals. First ray has a narrow unsupported longitude-sign crossing around
t124.069..124.200m;128queries only advance its fully queried prefix to~415m.
The remaining ~275km is retained as unknown, not silently skipped. This concrete
result rules out activation of the current classifier as a complete acceleration.
Increasing caps unchanged is not the next fix: remove unnecessary parent-domain
dependence and handle conservative weight ranges, then requalify actual behavior.

Archive docs/evidence/relief-classifier-20261111 is879494compressed bytes,
SHA256 52255531bf70fb6dee4f29e82604639266e8c22e2512678ea35735f2615e4463.
It retains all276inputs/results and interval leaves, driver/model snapshots,
policy, report and failed preflight logs. Separately pinned actual-ray archive
(a1f9e060) supplies field/UBO/rays; no embedded parents. Tests authenticate original
input bytes and recompute every classification and leaf. Reproduce:
The CPU run snapshots five direct/model modules, not the complete import closure;
other unchanged field-model dependencies are retained by the earlier qualified
composition archive cd6938b8 at source35748de15. Do not call the CPU pack alone
a self-contained executable bundle or a new GPU qualification.
`node --test tests/envelope-ray-classifier.test.mjs tests/relief-classifier-evidence.test.mjs`.
CPU wall time is NOT GPU frame time or a scene FPS measurement. No production,
shader/cap/default/geometry change follows from this diagnostic experiment.
