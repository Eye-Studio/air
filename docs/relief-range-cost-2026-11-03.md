# Range-Only Terrain Preparation Cost

## Implementation

`polynomial-relief-source.mjs` now exposes `queryHeightRange(rectangle)`.
It shares partition validation/source-knot preflight with `partition`, but
reduces each polynomial's Bernstein coefficient hull directly. It does NOT
build corner interpolants, residual algebra, mesh-error proofs or retained
fragment records. `geographic-sector-height-bounds.mjs` consumes this range-only
API. The old full partition API and its mesh contracts remain available.

CPU numeric policy is retained; the arithmetic reserve is conservatively
`max(8192,256*coefficientCount)*EPS*max(1,abs(coefficients))`. Bounds subtract/add
that reserve THEN the existing source numeric allowance, matching legacy
association. The first actual-data strict containment check exposed a one-ULP
narrower upper bound when the two reserves were added first. Fixed without an
epsilon waiver: the final range must contain the full old interval exactly.
Largest extra width in the authentic96-domain corpus is6.11e-9m, not a relaxed
0.75pixel or5mm geometric target. Numerical certification flags remain false.

`polynomial-relief-parent.mjs` and source `getKnots` no longer scan all602fine
nodes across five longitude turns and all513point nodes for every tiny query.
They compute candidate index intervals directly, include one candidate-node
halo against f64 boundary rounding, clamp to source dimensions, then retain the
ORIGINAL exact geographic inclusion predicate and coordinate expression.
No source knots, fade switches, support edges or wrap turns are omitted.

## Evidence

`docs/evidence/relief-range-cost-2026-11-03/` retains raw reports:

-41real global/fine/point/fade/support/dateline query knot hashes captured BEFORE
the index edit are ALL EXACT after it; source hashes and input rectangles saved.
-Independent full-enumeration tests cover1848point and252global/outside cases,
including exact nodes, adjacent ULPs and wrapped support.
-96authentic domains,2400canonical samples,1600discriminating point-omission
witnesses. Every new range contains the complete old interval, no epsilon.
-Final six paired AB/BA CPU batches: old full partition median15.5645ms versus
range-only9.7325ms, ratio0.62530. Both arms use the final indexed knot code;
this comparison isolates range construction, not the indexing benefit.

The same full primary planner retains489chunks/650chunk assessments/101occluded
leaves for the0/0 orbit view, maximum0.74959787803pixel at unchanged512/.75/cells16.
Everest STILL exceeds512. Recorded final durations2.277s/11.228s versus earlier
7.421s/26.405s; these are SEPARATE PROCESS observations including the old-policy
baseline check, not a controlled paired overall speed ratio. A prior range-only
run before indexed knots measured4.679s/18.339s. No isolated GPU or game FPS was
measured and these APIs remain preparation-only/off by default.

## Reproduce

```text
node --test tests/polynomial-relief-height-range.test.mjs tests/polynomial-knot-index.test.mjs
node tools/check-relief-range-cost.mjs ../single-point-cohorts-main NEW-report.json
node tools/check-geographic-screen-plan.mjs ../single-point-cohorts-main NEW-plan.json
npm test
```

Existing authenticated assets only; no acquisition/prebuild. Sources are the
CPU-authored32168675 packet, not captured game13691c. The paired checker warms
both paths, alternates order, retains all raw times, checks source identity and
exclusive-writes its report. Timings are not thresholds making correctness pass.

Independent Nash implemented9range tests and2enumeration tests, reviewed both
index loops, and is closed.17focused range/knot/parent tests pass;18prior source/
geographic tests pass. Final3554tests:3496PASS,58skip,0fail in41.254s.
No browser/GPU/native/build/production shader or deployment was run this step.

## Limits / Next

Preparation is still too slow for an unbudgeted UI/frame callback. Need bounded
worker scheduling/cancellation and moving-view ownership, while retaining
canonical rendering until complete publication. Everest budget, global selected
geometry cook/joins, GPU visibility/root/normal and matched full-frame image/cost
are still open. Do not replace the planet with one admitted local patch or claim
FPS improvement from CPU preparation. Original full game/world/native/water/VR
goal remains active. No root/user changes were reverted.
