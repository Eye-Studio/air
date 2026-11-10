# Local Query Initialization

## Shared Change

`optimizeClearQueryInitialization` in
`shaders/webgpu/ray-direct-query-composer.js` is a compiler pass after existing
clear composition. Browser RHI and native isolated exports invoke the SAME pass.
No new game/video flag or separate shadow algorithm. Older factories and their
historical byte-pinned proofs stay unchanged.

Only `direct-shadow-prepare.wgsl` changes: remove its97character five-sample
reset loop. Every pending sample is written by `directShadowStore`; clear-only
near-source samples write state4 and cannot consume stale ray fields. Body
checks count/state before loading origin/direction; character checks count before
load and state before intersection; reducer reads only state and scalar factor.
Keep zero count, factor, phase, emitter cursor, errors and visibility initialization.
Sky/ring early-outs,18stage catalog/19or59schedule,464B ABI and sample math unchanged.
Metadata `localQueryInitialization={version:1,resetSamples:false}` identifies this
pass. Reapplying/missing reset/changed guarded consumers fail closed.

Independent mutation review initially found the whole-body substring check could
match the Sun branch when local guard changed. The optimizer now scopes checks
to the actual LOCAL branch. All16mutations reject; this was fixed before GPU
qualification, not relabeled as a successful run of the weak guard.

## Actual GPU Qualification

Full child24964/session24710 exited0 in153.845s. Baseline is the authenticated
ORIGINAL5stage canonical graph, NOT a previous shared candidate. Seven modes,
four timed samples per role:56outputs exact, including original primary/house/
floor/sky witnesses and canonical four-mode references. Actual dispatch receipts,
packets, sources and timestamps retained. Candidate differs from the prior
demand proof by ONLY the exact97character reset deletion; other17WGSL files
match byte-for-byte. Layout/schedule differences vs canonical remain explicit.

Line child30600 exited0 in9.488s.32cases:26exactRGB-F32 positives and6invalid
controls. New below/boundary/above source distances .039/.04/.041 use a documented
zero-FOV camera at[0,0,-8] and line endpoints[-1,d,0]/[1,d,0]. At exact.04,
68ordinary rows retain state4 AND untouched0x7fc01234 NaN bits in origin,
direction and maximum-distance slots while producing exact finite color. Below/
above cases have zero such witnesses. This is actual poison evidence, not an
assumption that uninitialized words were zero.

Archive `docs/evidence/direct-query-initialization-20261110/qualification.zip`:
15,589,183B SHA256
`a7a1f6e5e1d5c004886ec0627d20aa31bf06597e7eca5032290aeb2482b5b24b`.
`tools/pack-query-depth-evidence.mjs` reconstructs original5stage baseline,
exact transformation from prior demand archive, consumer guards, all outputs,
commands and raw near-source poison witnesses. Existing depth/demand proof
branches remain strict and passing. Current-source/forged-count/restored-reset
tests prevent claimed success substituting for executed bytes.

```text
node --test tests/direct-query-initialization.test.mjs tests/query-initialization-evidence.test.mjs tests/query-demand-evidence.test.mjs tests/query-depth-evidence.test.mjs
```

Focused36PASS incl18actual Naga modules; host/native11PASS incl72actual isolated
candidate modules through Naga. Beauvoir's guard finding fixed and reviewed;
worker CLOSED. Assembly/name validation PASS. Whole-root/native serial gates
are recorded after terminal completion below.

Root6440tests/6402PASS/38skipped/0fail in325.076s, session4714 terminal exit0
(`.air-agents/query-initialization-full-tests-20261110.log`). Afterwards serial
offline gl-native check PASS15.65s/58existing warnings, session46810 exit0
(`.air-agents/query-initialization-native-check-20261110.log`). Default generated
native WGSL checked; not opt-in native-window execution. All owned jobs terminal.
No root production build replaced selected LAN distribution and no deploy issued.

## Cost Still Rejected

Measured medians milliseconds, original -> candidate:

| Mode | Original | Candidate | Budget |
| --- | ---: | ---: | --- |
| Hard0 | 1.638 | 3.768 | Fail |
| Sampled2 | 3.408 | 3.867 | Pass |
| Analytic3 | 1.180 | 2.327 | Fail |
| Headlamp off | .655 | 1.180 | Fail |

Budget is candidate <= original*1.10+.15ms. No default activation/deployment.
This is controlled Direct-only, not game FPS, actor/post/presentation or ordinary
startup. Chrome and all GROUND tabs remained untouched; user explicitly refused
switching tabs to menu. A later idle nvidia-smi snapshot was3%/1155MHz/P3/2163MiB:
do NOT reuse earlier70% observations or blame the entire regression on Chrome.
Timing is not a controlled isolated/cold-cache performance claim.

The180B/pixel/emitter reset-store deletion is SOURCE-LEVEL arithmetic, not
measured external-memory bandwidth. The full primary initialization still
constructs all13query slots (416B), and the directional producer clears10slots
(320B) before overwriting active rays. Audit these next with count/state/sky
ownership proof before further dispatch/compiler splitting. If cost remains,
consider memory coalescing/layout and sparse query work, not proxy lighting.
Public/selected b522636f7 unchanged; native ordinary opt-in consumption remains OPEN.
