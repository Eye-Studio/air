# Tight weights in existing split GPU field consumer

Opt-in tightSmoothstep now threads through reliefSplitSources and the existing
relief-split-gpu runner, restricted to explicit full-mix graph. Four existing
radial/point/parent/compose modules, five dispatches; no new renderer pass.
This run uses portable POINT angles and original parent angle bounds, not the
later CPU finite-parent source policy. Keep those candidate scopes separate.

Owned D3D12 RTX3060Ti child27572 completed exit0/23.790s, no GPU errors.
2461contexts,1884bounded/577unknown. In each of5dispatch sequences, all75360
retained scalar channel samples for bounded contexts are enclosed. State and
reserved lanes remain strictly validated. The changed-bound checker intentionally
compares against scalar values rather than requiring looser interval byte equality;
corruption tests exercise all40sample/channel lanes plus state corruption.
Dropping camera dispatch publishes NO field (all policies0); original1611
baseline camera-dependent rows also remain suppressed. All11resources destroyed.

Field classifications:1335positive,3negative,546straddling,577unknown. These are
context intervals, NOT1335complete Sun rays or image pixels. Per5stage sequence
timestamp totals0.590..0.852ms over5observations; not paired speed/P95/FPS.
Pipeline API preparation: radial2.027s, point12.095s, parent6.942s, compose.698s.
Startup remains too slow and is not qualified by this component execution.

Evidence: evidence/relief-tight-split-20261114/gpu.zip, four modules, five raw
work/timestamp buffers, missing-camera control, report, source snapshots/owner.
Replay rebuilds all modules, validates scalar channels, timestamps and negative
control. Default generated modules unchanged; no application activation/deploy.
Next complete parent-policy/bounds alignment and actual atmosphere consumer
cost/image gates before considering this an optimization of the game.
