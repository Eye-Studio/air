# Adaptive terrain preparation budget attribution

Status: preparation failure explained; cheap-first candidate rejected and removed
from engine. No GPU run, runtime activation or FPS improvement claimed.

The corrected full-RHI view fails specifically on total source sample calls,
not triangles. Existing geometry reaches20598triangles/10451vertices with all
13training probes below the reserved4cm threshold in7rounds. It has already
spent237129of250000calls. Independent3point-per-triangle validation needs61794
more calls; only12871remain. Thus failure occurs during validation, with null
tile/validation and no publication, not a finished5cm acceptance.

`tools/helpers/adaptive-relief-rhi-patch.mjs` now retains the failed preparation
as the thrown error's cause. `tools/adaptive-relief-rhi-replay.mjs` writes that
diagnostic rather than losing round/call/reason information in an assertion.
`describeAdaptiveReliefRhiPatch` shares exact actual-view descriptor construction
between replay and tests. No algorithm or cap is changed by these diagnostics.

## Rejected bounded alternative

A tools experiment first deferred the full13probe stencil until cheap
centroid/edge-midpoint refinement converged. It exhausted the unchanged8round
limit: late full-stencil failures still required refinement. That intermediate
report is not the final candidate and its exact source was not retained.

The final variant used the same cheap4probes to reject triangles early, but
required all remaining9probes before accepting any triangle in each round.
It preserved20598final triangles, all13training probes,3independent holdouts,
4cm training reserve/5cm target and all original caps. It spent233692calls
before validation, saving3437 (~1.45%) against237129. Still insufficient;
it also exhausted250000calls during holdouts and returned null. This is call
accounting, not measured wall-time/GPU performance or holdout acceptance.

Both experimental changes were removed from canonical engine and worker policy.
The final candidate's exact module and both canonical/final reports are retained
in `docs/evidence/adaptive-terrain-stencil-cost-20261115.zip`, SHA256
`04f936bac9b175980e0289c419e08cb43755f835dd526ee4c7ea3fdd4a3b0189`.
Tests execute the archived module against the authenticated original full-RHI
packet/view, independently replay both failures, and assert the rejected flag
is absent from the current engine.18focused attribution/full-RHI/adapter/
adaptive/manual tests pass. No GPU or browser was started in this milestone.

## Next boundary

Do not raise250000calls, reduce independent validation, revive the cheaper
off-view patch or sweep probe orders again. The next design must account for
view-dependent visible-region LOD and spatial partitions with shared edges and
an inclusive budget. Merely giving each child tile a fresh250000call allowance
would multiply work, not solve the cost. Preserve the existing close-detail and
scalar/physics alignment gates; a screen-space LOD method needs its own explicit
pixel-error evidence, not a relabelled5cm pass.
