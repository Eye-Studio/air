# One saved-state continuation for horizon witnesses

Completed one GPU dispatch on the archived8-state array: only4 pending states
called `advanceReliefRoot` with a1024-step chunk cap. The4 completed controls
remained byte-identical; no original prefix, scalar solver or field-only probe
was rerun. Exact source/frame/ray/range/epoch guards passed.

All4 pending rays became hits, with cumulative steps1055,1189,1042,1052
(31,165,18,28 additional steps). Distances were6614.800293,6597.559570,
6575.386230,6579.323242m. The corresponding mesh distances differ by18.169434,
32.008789,37.726074,30.616699m. Thus the old1024-step scalar negative sentinels
were not completed misses for these witnesses; the mesh is not thereby exact.

Owner21164 exited0 in3258.307ms, no deadline expiry, empty GPU/cleanup errors,
fenced destruction of7 buffers. Seven tests pass, including Naga and guards
against modified terminal states, changed range/epoch and excessive chunk work.
No CPU field queries, mesh preparation, restoration or first-prefix execution.
Internal GPU field-call counts were not instrumented. Wall time is process
time, not frame performance.

Implementation: `tools/conforming-depth-root-tail-gpu.mjs` and helper.
Actual receipt: `docs/evidence/conforming-depth-root-tail-20261116.json`;
retained raw state/guard buffers have matching `-state-` and `-guards-` names.
Original uniforms/field/production source remain authenticated in the depth
archive. This qualifies one ordered continuation of these4 states only; no
continuous first-zero oracle, mesh/runtime activation or FPS acceptance.

Do not repeat this completed chunk. Next integration must address pending-as-sky
without merely increasing every pixel's march budget. The earlier full-RHI
tail cost rejection remains relevant; numerical success does not overturn it.
