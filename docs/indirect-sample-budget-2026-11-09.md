# Indirect sample budgets, lane order and inactive-work floor

## Decision

Do not promote these candidates to the default game renderer. Reducing sample
count preserves the estimator's energy but increases variance and does not
deliver the required frame budget. An exact lane permutation has only a small
observed benefit and a compilation regression. Do not repeat these unchanged
workloads or tune random seeds to manufacture a winning image.

Previous goal turn was progress: checkpoint `9f6004069` integrated the staged
field owner and retained its actual GPU evidence. This continuation adds real
sample-cost/energy evidence rather than assuming four rays cost four times one.
The complete goal in `platform-parity-goal.md` remains active and incomplete.

## Shared Implementation

`engine/render/indirect-sample-budget.mjs` defines optional 1/2/4-sample policies
over the existing four equal-area cosine-disk strata. Four returns the original
indices; two chooses opposite radial strata from a hashed rotation; one chooses
one stratum. Within-stratum jitter and all physical ray transport stay unchanged.
The estimator averages **all** samples using 1/count, including blocked rays.
Keeping the old 0.25 factor with one/two samples incorrectly darkens lighting.
Finite-grid balance and analytical moments do not prove IID randomness or
temporal convergence, particularly through small apertures.

`shaders/webgpu/indirect-sample-budget.mjs` specializes the classifier, active
lane addressing and resolve normalization without changing allocation/binding
upper bounds. Compact active lanes avoid holes in each four-lane pixel group;
all root queries still use the same exact functions. Full readiness clears and
poisoned root ranges are retained; fresh nonwrapping tags reject stale state.

`shaders/webgpu/indirect-lane-order.mjs` is a separate **four-sample-only**
permutation: sample-major lane = stratum * tilePixels + pixel. Classifier writes,
three pixel associations and resolve reads move together; sample sequence,
sum order, per-lane query slots and physical weights are unchanged. Low-budget
and sample-major specializations cannot be mixed silently.

`rhi/webgpu-budgeted-indirect.mjs` composes these explicit compile policies with
the existing bounded owner. Default four/pixel mode forwards original requests
by identity. No ordinary browser/native entrypoint imports it, no setting or
scene activates it, and no existing runtime shader source changed this turn.

## Actual GPU Results

`tools/indirect-sample-budget-gpu.mjs` uses the authenticated real 512x320 Earth
primary G-buffers, existing terrain/relief and F64 origin, zero-RGB base and
alpha 7.25. Same frame/tick and exact per-ray transport; placeholder materials,
no character/direct/optics/post/present. Every timed sample is poisoned, read
back and compared with its role's first image. Six measured rounds follow one
warm round. These are component GPU timestamps, not ordinary FPS.

| Owned Run | Four Samples | Two Samples / Candidate | One Sample |
| --- | ---: | ---: | ---: |
| initial budget, exit0 / 23.324s | 34.603008ms | 30.670848ms | 27.983872ms |
| compact budget, exit0 / 66.343s | 34.406400ms | 28.934144ms | 26.738688ms |
| sample-major, exit0 / 45.334s | 34.603008ms | 33.980416ms | not tested |
| inactive GI control, exit0 / 20.713s | 35.684352ms | 4.259840ms | not tested |

All four processes completed under the owned 6GiB/120s guard, reports have
zero GPU errors. A separate 100s device watchdog bounds device cleanup. Initial
budget did not assert live selector outputs during execution; later independent
CPU selection from its raw four fixed-stratum images passes. Preserve that
original report/source, do not relabel it as the stronger later run.

Permanent raw archive: `docs/evidence/indirect-sample-budget-20261109/`.
It preserves all four source generations and report pins with 94 unique blobs,
60 local compressed blobs (2,700,448 bytes) and 34 authenticated sibling reuses.
`tools/pack-indirect-sample-evidence.mjs` and the seven evidence tests reduce
timestamps and F16 images independently of the GPU workload and renderer,
including repinned corruption controls. Cross-run four-sample outputs and
physical input buffers match exactly. No historical report is rewritten to
claim a stronger executed assertion or later source equivalence.

Compact budget checks the actual one-sample output against the CPU-selected
fixed-stratum output **bit for bit**. Two-sample output agrees with the average
of its selected opposite strata within F16 rounding. Four fixed strata averaged
reconstruct the original four-sample image; maximum absolute error .0004119873,
two-sample maximum .0003662109. This proves normalization/selection on the
executed fixture, not low-noise single-frame or motion quality. The CPU oracle
uses the recorded browser-mono pixel-center convention, zero coverage jitter
and render serial1 -> tick0; it is not a native/stereo oracle.

Sample-major's entire image is bit-identical to four/pixel order, but observed
saving is only ~1.8%. Its trace pipeline compiled in 19.13s versus 12.10s for
the original. Compact one/two trace pipelines also take ~19-20s. These are
recorded driver compile times, not matched cold-cache benchmarks.

The inactive control retains the whole tiled graph, buffers and pipelines but
sets the solver off in the owned frame. It reproduces the retained base exactly.
Its 4.26ms is an observed inactive-work floor, **not useful lighting performance**.
Do not subtract it as an additive attribution proof: active dependencies,
memory traffic and divergent traversal differ. Nevertheless it rejects the
claim that all ~35ms is merely an unavoidable empty pass/clear overhead.

## Next Action And Limits

Target the cost and divergence of the actual terrain/body traversal or use a
depth/normal-safe lower-resolution indirect estimator with explicit temporal
quality gates. More source splitting, lane-only permutations or fewer rays
alone are not a demonstrated solution. A production temporal method must reject
disocclusion/history mismatch and retain visible-sky occlusion at the doorway;
do not mask missing lighting with a fixed ambient term or lower energy.

No web build, Cargo generation or deployment is required for this tools-only
candidate: production module entries and shared default shader bytes are
unchanged. Actual D3D12 candidates were compiled/dispatched, not merely assembled.
Ordinary browser image/FPS, native, temporal quality and default admission remain
open. No production fix or 100FPS claim is made.

Integration: 14 focused policy/mapping/reference tests and seven archive tests
passed. Final full Node run: 5828 tests, 5790 pass, 38 skip, zero failures,
129.111 seconds. Default pass assembly validation and whitespace checks passed.
No Cargo generation ran concurrently with the Node snapshot tests.
