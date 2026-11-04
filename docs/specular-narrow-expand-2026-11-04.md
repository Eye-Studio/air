# Narrow Expand Entry Loads: Predeclared Cost Gate

New method, distinct from closed lazy per-root scalar context/fission: replace
the Expand entry's aggregate `base` storage load with exactly its three used
fields (reflOrigin/reflDir/useShaded), leaving ray math, geometry, record ABI,
other functions/stages and tile-major dispatches unchanged. Driver benefit is
unknown; dead fields may already be removed. No production source change.

Pure exact-anchored transform: `rhi/specular-expand-narrow-loads.mjs`; actual
frame217 smoke and changed/foreign/double/collision rejection tests. One bounded
Codex worker owns this transform/tests and independently reviewed the new owner
variant/timestamp path. Coordinator owns integration and GPU acceptance.

Before cost observation: same browser/device, SAME resource/layout/group objects,
only Expand pipeline overridden. Every run restores all inputs, poisons output,
and compares complete captured frame217 F16 output with zero tolerance. Original
reference stays usable on variant compile failure; close drains variants/maps.
Explicit timestamp-query brackets only the original grouped compute pass;
uploads/output poison/readback are outside the measured interval.

Fixed protocol: two warmup blocks excluded;16alternating AB/BA blocks with4
samples per arm,64measured samples per variant. All144warmup/measured outputs
must be exact and timestamp-positive. No tuning/retry based on cost outcome.
Required captured-component gate: candidate median at least5% lower, p95 no
worse. Current UI uses lower empirical order statistics floor((n-1)*q), including
the lower median. Independent review flagged estimator ambiguity BEFORE results:
also require ordinary even-sample median and interpolated Type7 p95 to meet the
same thresholds from retained raw observations. Both must pass for acceptance.
This is a stricter predeclared additional check, not a post-result threshold.
No whole-engine FPS/native/default/public acceptance follows from component cost.

## Actual Result: Closed / Cost Gate Rejected

ExistingChrome4/tab1570324723 +HTTPS16564, exclusive
`/tests/specular-narrow-expand-20261104-v1/tests/specular-browser-replay.html?real=1`.
Same frame217433945096B, actual resource/layout owners shared by both pipelines.
Original creation81.3/4295.2/7694.5/45305.6/119.1ms; candidate Expand5905.1ms.
These creation observations are not a controlled cold-cache comparison.
Two preflight reference outputs exact with positive timestamps52.559872/21.364736ms.

ALL144warmup/measured full outputs are bit-exact against captured fxTemp, including
253723392half-word comparisons.64measured samples per variant retained in
`docs/evidence/specular-narrow-expand-samples-20261104.json`;128raw durations,
block ownership, captured/reference/candidate/source hashes are stored. The
transcribed observations are checked against the actual UI's lower quantiles.
Browser console GPU errors empty; Close replay visibly completed afterward.

| Estimator | Reference Median | Candidate Median | Reference p95 | Candidate p95 |
| --- | ---: | ---: | ---: | ---: |
| Live lower quantile | 21.954560 | 27.197440 | 49.545216 | 52.101120 |
| Ordinary median / Type7 p95 | 21.987328 | 27.295744 | 50.4922112 | 53.2709376 |

Both predeclared acceptance checks FAIL: conventional median is24.1431% higher,
and p95 is worse. Durations vary substantially18..56ms, so do not infer that the
shader permanently causes exactly24% regression or claim a proven register/
occupancy mechanism. What is established is failure to demonstrate the required
gain under this fixed paired gate. CLOSED/COST_REJECT; no changed-load ordering,
packing, inline/context or cold-retry rescue of this same method. No production
integration/default/public shader change. Disabled research transform is retained
only so the experiment is reproducible, not as an engine option.

## Reusable Owner Changes

`rhi/specular-browser-replay.mjs` now supports explicit optional timestamp-query
capability and atomic named pipeline variants on the SAME buffers/textures/
sampler/layouts/bind groups. Only supplied stage sources compile; all other
pipelines remain original. Failure never publishes a partial variant, and close
drains compilation/maps before retiring shared resources. GPU timestamps bracket
the original one grouped pass, with resolve/readback after pass end. No timing
in the ordinary game and no extra copies or work from this owner unless requested.

The benchmark UI is still loopback-only and explicit. Final source uses
`rhi/specular-replay-cost.mjs` conventional Type7 statistics, with tests for even
median/p95, insufficient/invalid input and tail-cost rejection. Live v1 used the
earlier lower estimator; final Type7 was recomputed from the SAME observations,
not from a new GPU run. Both definitions were fixed before result observation.
No tolerated image difference, quality reduction, new geometry or fewer rays.

One transform worker also independently reviewed owner/timing/AB ordering;
coordinator added owner/variant/timestamp tests. Focused actualcapture transform
13PASS; owner13PASS; UI/statistics7PASS. Final full suite is in the handoff.
Final full suite3237total/3184PASS/53skips/0fail57196.7061ms. One additional
skip is the explicit capture-file transform smoke, separately executed13/13.
After Close replay, verified and removed only the private staged433945096B
capture copy; Downloads original remains. No additional process remains live.
No Cargo/game build/public deployment is justified for this rejected QA-only
candidate. Existing game goals (performance/water/world/mobile/XR/stores) remain.
Next must be a materially different bottleneck intervention, not this entry-load
rewrite again. Heavy-stage32-thread groups are a possible UNRUN occupancy
experiment only; the searched decision ledger/history/cost receipts showed no
same trial, but check actual implementation before choosing it. It would require
matching per-stage dispatch extents/full-output validation, not dropping threads.
