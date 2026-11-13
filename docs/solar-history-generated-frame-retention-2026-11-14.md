# Preserve history resources across generated frames

The ordinary presenter trial called session.update(eligible:false) on every
skipSceneRender frame. The session correctly interpreted that as scene
ineligibility and retired its prepared owner. Alternating real/generated frames
could therefore repeatedly dispose/reprepare the history pass and lose reuse.

An actual presenter+session regression test failed before the fix, recording
`begin,end,retire` on the first generated frame. Presenter now leaves scene
session membership untouched on generated frames: no scene upload/history
request/phase advancement and no retirement/recompilation. Next real frame
rechecks full eligibility, dimensions and source before using history.

Tests cover three consecutive generated frames retaining the same owner, and
resize during a generated interval: next real view stays canonical while old
history retires and the new size prepares. Genuine cloud/path/stereo/custom
primary ineligibility still falls back through existing policy. Session ready
means resource readiness, not that a generated frame used solar history;
validated submission counters distinguish actual work.

35 focused presenter/session/submission/optical tests pass. Source HTTPS4196
still uses PID20924 and serves the updated presenter exactly without restart.
No new GPU/browser/frame-generation image/FPS acceptance, production deployment
or default activation. This fixes host resource churn, not frame interpolation
quality or whole-game performance.
