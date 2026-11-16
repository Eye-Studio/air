# Browser retirement initialization scope

Real Chrome QA startup on source HTTPS4196 failed before scene compilation:
`Rigid retirement owner dependencies required`. Narrow dependency diagnostics
identified `idle guard`, not the queue or Set containers.

`rhi/webgpu.js` constructed the retirement owner outside the try block that
declares `mutableRigidResources`. The block declaration was not initialized
at the outer callsite. Construction now occurs inside that same lexical block.
Dependency validation remains strict and identifies the missing dependency.

After reload, actual Chrome QA Rocket reached the rendered preview and Jolt
geographic collider; the dependency failure was absent. This is startup
acceptance only, not final shader readiness or FPS acceptance.

Early preview HUD (only two samples, concurrent compilation) showed CPU
simulation median309.40ms, physics215.20ms, camera-relief89.65ms, GPU75.96ms.
These are not steady-state measurements, but they identify CPU work missing
from isolated root benchmarks. Next inspect those live CPU subsets after
preparation; do not infer that another root microbenchmark fixes browser FPS.

No other browser tabs, production build or local4173 server were changed.
