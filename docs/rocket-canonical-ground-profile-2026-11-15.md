# Canonical Ground Hardware Profile Preparation

The current full-RHI memo trial identifies Sun-0 ground atmosphere at
348.454912 ms. Prior Nsight capture used Sun-0 horizon with a delivered
atmosphere query budget, and lacks representative source-correlated counters.
It cannot explain this canonical dispatch. Do not repeat its failed sampling
configuration unchanged or infer spills from timings.

`tools/rocket-rhi-frame-gpu.mjs` now accepts the strict opt-in
`AIR_ROCKET_PROFILE_CANONICAL_GROUND=1`, requiring the existing five profile
flags. It selects the existing ground sweep view and Sun elevation zero,
omits the old atmosphere budget from renderer creation, and records null budget
in settings/readiness. The default historical profile is unchanged.

The same eight warm frames, readiness checks, token/PID release gate, pass
markers, bounded steady loop and cleanup remain. This is QA tooling, not a
runtime optimization, production setting or measured hardware result.

Eight CPU tests cover strict admission, candidate isolation, view/budget source
wiring, release and steady lifecycle. No GPU profile has executed this mode yet.
Next receipt must pin actual shader/input identities and distinguish physical
registers, spills/local memory, occupancy/limiting resource, active lanes and
source-correlated stalls. Missing counters must remain unknown. No cap increase
or quality reduction is justified by this preparation.
