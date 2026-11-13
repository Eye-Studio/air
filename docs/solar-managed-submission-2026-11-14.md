# Managed solar history submission

Explicit RHI option `createAtmosphereSolarHistoryPass({trackSceneContent:true,
manageSubmission:true,...})` owns validation scope, matching encoder submission,
abort/discard and fenced disposal. Default remains manual/OFF. The controller
is `rhi/solar-history-submission.mjs`, registered by `env/browser/modules.mjs`.
Managed creation without tracking rejects. Source-bank ownership is retained:
the framegraph sees the original branded owner, while a separate controller
validates owner and encoder when encoding.

Pending completion or sticky submission failure selects the canonical pass,
without waiting in drawView. Successful submission publishes only after owner
validation and fence. Abort discards only unsubmitted work and observes scope
settlement. Disposal requires a successful global queue fence, drains pending
validation/completion, disposes managed history owners, then borrowed scene
resources. Drain alone is not retirement proof. Null/undefined rejection reasons
are failures too. Manual QA behavior remains unchanged.

Independent Codex worker implemented the controller and six tests; coordinator
integrated RHI/dispatch and four host tests. Review found a branded-wrapper bug,
fixed by retaining the original owner and separate submission interface. Final
review found no further concrete scoped issue.

Actual D3D12 managed-controller GPU run: exit0, 0.661s, 28 frames, zero GPU
errors, exact resets at 0/13/26 and reuse at 12/25. Different uploaded depth
changes transport. Archive `evidence/solar-managed-submission-20261114/gpu.zip`
contains raw pairs, keys, report and executed controller/owner source snapshots.
The GPU run exercises the controller with synthetic primary depth, NOT the
complete RHI integration or ordinary Rocket scene. Host tests cover integration
hooks, matching branded dispatch, canonical fallback and retirement ordering.

Still open: positive canonical primary producer certificate, admitted source
texture dependency closure, full-RHI geometry mutation/reset images and complete
frame CPU/GPU cost. No automatic activation, production deployment, native
qualification, startup improvement or ordinary FPS claim.
