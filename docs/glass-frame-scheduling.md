# Glass GPU Scheduling

## Production Contracts

`env/browser/glass-liquid.mjs` previously sent an optical draw on every RAF,
even while previous draws were queued. At512x403 this delayed simulation and
misleadingly showed120submitFPS. It now permits one outstanding draw; physics
keeps its independent scheduling, fixed step and iteration counts.

`rhi/glass-liquid-view.mjs::draw` returns completion from a fence captured
immediately after submit, not a later microtask. The host tracks completion
before teardown and counts completed draws instead of RAF callbacks. This is
GPU-completed renders/s, not physical monitor presentations. Resize waits for
the outstanding draw and clears timing histories; pending update samples from
an earlier resolution generation are discarded.

Optional `?glassProfile=1` requests timestamp-query only when the adapter
supports it. The view owns one query pair, resolve buffer and readback slot;
busy profiling skips a sample, never skips the optical draw. Returned measurement
is paired with its exact draw and resolution. Timestamps are nanoseconds in
browser WebGPU; `/1e6` gives milliseconds. Unsupported profiling returns null.
Failed profiling cannot create an unhandled rejection. Resource retirement
waits for mapping and fences; device loss releases owned resources once.

## Browser Evidence (2026-10-04)

SAMEIAB2/tab1, RTX3060Ti,512x403, stationary authored Glass,2475published nodes.
Optical WGSL/camera and density4iterations/3substeps were unchanged.
Public671134b old queue:105.643wallseconds ->29.05simulationseconds (0.275x).
New local queue with GPU profiling:182.123wallseconds ->181.916simulationseconds
(0.999x). These are observed tempo windows of different durations, not a matched
GPU speedup or a claim that the shader became faster.

New rolling120samples: view GPU median7.143424ms/p957.929856ms; draw+queue
median17.3ms/p9519.0ms; update+queue+feedback median21.3ms/p9523.2ms.
About44completed draws/s; no browser errors observed. Evidence under.air-agents:
glass-512-unbounded-tempo-20261004.json,
glass-512-bounded-profile-tempo-20261004.json,
glass-512-bounded-profile-20261004.png. Native/Metal/high-resolution acceptance
is separate; 512px remains prototype quality, not the final resolution target.

## Checks And Limits

Cursor glass-view-completion-profile-20261004-8eef98a4 completed96.77s,
two allowed files/no violations. Codex Ramanujan review found late fence capture
and mixed-resolution timing; both fixed with regressions.22focused host/view
tests pass. Full1261tests passed after two added pour-diagnostic tests.
Tests execute actual host scheduling with injected GPU endpoints, not a second
scheduler. Real GPU timestamp readback above independently establishes execution.
Pouring, liquid volume, persistent puddles and physical tension remain open.

## Release Candidate And Delivery

Release4e741e5973ff138cd21914e51e22b391cb121e2f contains only two production
changes above, the focused tests and two evidence documents. Candidatev12 tree
5d4340894425500b923585240d9ccf1006241b70 was exported with a separate index;
only those two web inputs differ from the previous release. Independent npmci
and web build passed, reusing the fresh v11 WASM because its sources did not
change. Candidate manifest is not a release SHA or clean-deployment proof.

Actual candidate512x288 ran beyond64simulation seconds, dropped0s,
about47completed renders/s. Rolling120samples: view GPU median5.701632ms,
p956.356992ms; update+queue+feedback median20.7ms/p9522.3ms. Console errors
empty. Different viewport from the earlier512x403 benchmark, so do not compare
these GPU times as a speedup. Image: .air-agents/glass-v12-candidate-20261004.png.
Actions37180400419 build/deploy SUCCESS; independent trusted HTTPS verifier
confirms release4e741e5 built2026-10-04T05:37:30.258Z and downloaded bundles
app.bb8bc1a671.js, character.5d61146ea6.js, styles.1eb65c50da.css.
Actual public SAMEIAB2/tab2 (old tab1 was absent) ran beyond79simulation seconds,
512x288/2475nodes, dropped0s/about47completed renders/s, console errors[].
Evidence: .air-agents/public-glass-4e741e5-20261004.png and
.air-agents/public-glass-4e741e5-metrics-20261004.json. This establishes the
published queue fix executing, not full glass/puddle quality or native parity.
