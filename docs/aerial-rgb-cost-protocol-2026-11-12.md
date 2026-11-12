# RGB Aerial Whole-Frame Cost Gate

Predeclared BEFORE cost execution. Reuse frozen candidateee11b9aa0 and the same
12state source/camera/Sun/view/mesh/asset settings as the completed HDR gate,
archive42e96b9b7ebd923b0627b9dd8da88488234f1a002372564fd048a3cbdc9065f1.
No HDR comparison, counters, shader rewrite, quality reduction or field force
override in measured frames. Ordinary current-view field cost admission remains.

One RHI/device/resources; prepare field/reflections before measurement. Fixed
ABBAAB: canonical,candidate,candidate,canonical,canonical,candidate; each role
visits all12states with8warm+32measured real frames. Only field enablement varies.
Await actual GPU timestamps and fences before detaching each sample. Preserve
whole-frame/pass timings, CPU submit/fence, cumulative and per-frame allocation/
image-upload counters, actual field selection, source/core/reflection readiness.
No measured recurring buffer/texture creation or image uploads, including between
observations. Active field must encode exactly produce+resolve, not canonical
atmosphere on top; rejected views retain canonical atmosphere.

Each state's same-role GPU-median drift across3cohorts must be<=10%, otherwise
INCOMPARABLE, not an accepted optimization. For all3pairs and all12states require
candidate/canonical whole-GPU median andP95<=1.05 AND submit-through-fence median
andP95<=1.05. The pooled96samples/role must meet the same four GPU/fence median/
P95 limits, not only each pair. Predesignated view-ground must have active field on every measured
candidate frame, pooled GPU median at least5%lower and all3paired medians lower.
No post-result threshold/view changes or unchanged rerun after failure.

After ALL measured cohorts, use a separate8warm-frame canonical/candidate pass
per state to retain final display bytes. Require every RGB delta<=1LSB, alpha exact,
1024x640RGBA. These controls include final rigid/post presentation but are static:
they do not qualify moving silhouettes, temporal artifacts, smoke or VR.
Existing same-frame HDR gate remains mandatory and independently retained.
JSON checkpoints introduce common gaps after states, but display readbacks do not
run inside any timed cohort. This is not uninterrupted timing; retain the drift
gate. Verify the complete source-path set and exact frame/asset inputs
against the prior HDR capture, not only a subset of listed source hashes.

AIR_ROCKET_AERIAL_RGB_COST=1 requires NEAR_GROUND/UI_LIGHTING/CAMERA_RESIDENCY/
VIEW_SWEEP/SUN_SWEEP and excludes RGB_COMPARE and other candidates. One bounded
owner, no background rendering competition. Browser is currently active; cost
run is NOT started until a clear GPU slot exists. Partial checkpoints are not
completion; controller restores canonical selection on success or failure.

## Implementation Status

tools/helpers/aerial-rgb-cost-cohort.mjs owns the bounded schedule and detached
observation/checkpoint lifecycle; independent worker implemented these two files
with its unit test. Coordinator integrated the RHI runner and strict acceptance
in tools/aerial-rgb-cost-evidence.mjs. tools/verify-aerial-rgb-cost.mjs binds the
complete source set, frame and asset inputs to the retained HDR gate and compares
raw display channels. Review found missing pooled quantiles/source-set completeness;
both fixed before any cost run. No result has been measured or admitted yet.
