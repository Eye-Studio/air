# RHI Fence Retirement

Production RHI disposal previously swallowed onSubmittedWorkDone rejection and
continued destroying primary/rigid/scene resources. A failed fence is not proof
that submitted users have retired. Disposal now propagates that rejection before
owner disposal, surface unconfiguration or lease release. Existing rejection
handling clears the attempt promise so callers can explicitly retry.

tests/character-rhi-retirement.test.mjs injects a refused queue fence with both
static and planetary primary owners and a device lease. It proves zero resource
retirement/unconfiguration/release on rejection, then one successful retirement
after a successful retry. Seven lifecycle tests pass, including compiler-drain
ordering and previous refit/monitor/admission/optical/view failure paths.

This is deterministic host fault injection, not actual GPU device-loss recovery.
A permanently rejected fence needs an independently confirmed device-loss policy;
this change deliberately does not assume loss or force destruction.

Follow-up: rigid texture upload failures now also retain the texture in the
RHI-owned set when its retirement fence rejects, and aggregate both the original
upload error and fence error. Successful fences still destroy/remove the texture.
tests/rigid-upload-retirement.test.mjs covers late/static/planet uploads, mip and
mesh-upload failures, both fence outcomes, bitmap closure and drained upload jobs.
All12upload controls plus7disposal controls pass. Real device loss remains open.
No shader/image/FPS or production deployment claim follows this host-only fix.
