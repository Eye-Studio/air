# Renderer Candidate Decisions

## Current

Local DDA corner reuse CLOSED/NUMERIC+COST REJECTED:
docs/terrain-dda-corners-2026-11-02.md. Complete original bodyhelper with0/16/18
and3418capturedro/rd. Only cardinalcell cornerreuse;21rootworddifferences and
.423964->.446998ms (+5.43%). No local-load/branch-layout retry, default or game
integration. Completehelper is NOTcomplete traceScene or frame/FPS acceptance.

Exact point-height R32 texture CLOSED/COST REJECTED:
docs/terrain-word-texture-2026-11-02.md. Full-byte upload proof and56368 output
word equality PASS; actual leaf ro/rd component .872552->.899170ms,3.05%slower,
p9514.19%worse. Normal-offset diagnostic also no useful gain. Zero-texture
control changes all3418 replayed roots. No resource/default/public integration.
This helper replay does NOT reproduce the complete saved closest hit; qualify
actual stage/source/context before another optimization, not another partial
helper claimed as a game workload. Small-angle atan2 was already rejected at
fa30a4aad; do not reopen it after seeing the projection calls in this source.

Demand-driven omnidirectional sky CLOSED/QUALITY REJECTED:
docs/demand-sky-field-2026-11-02.md. Actual45721/262144 requested/produced cells,
all finite; primary fields exact. But scene p99.9 .04587/max .18389 exceed
fixed .01569/.09412 limits. Canonical path restored; no cost burst, dimension
tuning, default or public promotion. Field production is not quality or speed.

Later mesh source audit OVERRIDES the next-mesh timing advice below:
`docs/planet-mesh-flat-field-rejection-2026-11-01.md` on shared-terrain-bvh
shows21.86km planar error for the actual default cover even on a flat sphere.
No unchanged mesh comparison/promotion. Its10.289ms is not quality preserving.
Current NEW delta is demand-driven omnidirectional angular production, not
the rejected current-view field or unconditional full-sphere LUT. Separate
receipt `docs/demand-sky-field-2026-11-02.md` owns its actual acceptance state.

Fused current-view sky field CLOSED/COST REJECTED:
docs/fused-view-sky-2026-11-02.md. Actual field production and eight-field
fixed-view quality PASS, wholeGPU36.307/37.093/36.536ms original/candidate/original.
Candidate1.5..2.2%slower; no interpolation-size rescue/default/public promotion.
Next missing mesh gate is matched ground-view HDR/cost, not a new aggregate or
admission prototype: those already exist throughffd4bc77 on shared-terrain-bvh.
Its10km/no-actor10.289ms result is NOT a matched production Earth speedup.

Current-frame sky demand measured, not optimized:
docs/sky-consumer-demand-2026-11-02.md. Actual788x559 primary48188 +Specular14256
sky calls (62444total), same frame/source, no errors. Shared reduction/owner and
optional hooks are research-only; no cache/default or cost gain. Fixed counts
complete; next material candidate must reduce producer coverage/current demand,
not rerun the old unconditional LUT or exact moving-Sun cache.

Point projection fusion whole-frame scope PASSED fixed numeric/cost gates:
docs/point-fusion-release-2026-11-02.md. Original41.288/candidate38.535/
original41.026ms, exact seven fields, omitted-world detected, wide-FOV exact.
Different from the failed Specular-only scope; no new passes or reduced detail.
Shared production integration prepared; ordinary/native/public gates separate.

Public844e8348: strict adaptive dry-Earth source policy + canonical aerial reuse.
Prior77a41f30: guarded parent Solar reuse. Receipts:
docs/adaptive-relief-default-2026-11-01.md and
docs/solar-parent-release-2026-11-01.md. These are small published steps, NOT
the full performance goal,100FPS, native parity or instant shader compilation.

Production shader formulas/resources are shared; default selection and owned
publication must remain separate from pure WGSL generation. Missing/unknown
data stays full. No new passes solely to make source files shorter.

## Do Not Repeat

Compact opaque Earth SSR geometry CLOSED/COST REJECTED:
docs/screen-reflection-scene-2026-11-02.md. Same-frame quality passes but only
204/23782rays reused. WholeGPU38.404/44.466/38.240ms original/candidate/original,
15.8--16.3%slower. No unchanged retry/march-count rescue/default promotion.
Implementation/QA0ba6644a on codex/screen-reflection-geometry-20261102 ONLY;
not shipped engine code on main. A different caller/workload needs a material
new method and fresh scene cost/quality evidence, not a renamed retry.

| Method | Actual Result / Constraint |
| --- | --- |
| Earth character GPU-refit default | CPU49..55%lower but encoder median3.51..3.88%worse; fixed2%guard FAILED. Optional mode retained; no unchanged rerun. Receipt earth-character-refit-cost-2026-11-01.md. |
| Current-source Specular attribution | Completed240frames: Expand7.80/Solar8.39ms of37.42ms instrumented encoder. Attribution only; no new pass optimization/FPS claim. |
| Narrow parent Solar | Published; new callers, moved HDR and wholeGPU gate retained. No unchanged rerun. |
| Adaptive single-v3/pair-v4 + full-clear aerial | Fixed combined cost gate and new mono/stereo transitions complete. First uncached pair137s remains slow. |
| Forced point-pair on every v3 without matched aerial | Rejected cost gate. Adaptive is not permission to force pair everywhere. |
| Broad outward Solar guard | Component gain did NOT improve whole frame; cost closed. |
| Six-clone camera SKY shortcut | Changed-view raw HDR counterexample; do not waive threshold. |
| Private sky context/header caching | Component/startup regressions; source shrink alone is not a compiler optimization. |
| Cooperative sky, combined/split4ray and1ray16lane | Actual NVIDIA compiler failures/device loss; no packing/name retries without a material compiler explanation. |
| Dynamic atmosphere loop-bound variant | Actual Direct/atmosphere cost failure. Do not rediscover changed loop bounds as a new cure. |
| Mixed interval root consumer / minmax tree | Actual GPU cost regression despite numeric/model checks; no default installation. |
| Nearest local hit as global endpoint / local DDA replacement | Earlier uncovered terrain/mask semantics matter; old no-win/correctness gates remain closed. |
| Complete optical-depth LUT/source projection | Full production Solar still compiled slowly. Tiny kernels are not production startup evidence. |
| Native application pipeline-cache prototype | No useful additional measured gain; not browser/DX12/Metal cache or MetalFX. |

## Unfinished Work

The shared source-aligned geometry/worker prototypes are NOT production primary
hits. Error bounds alone do not certify grazing first-root/normal/material/mask
ownership; integrate only with actual nearest-hit and full-frame quality/cost
evidence. Do not repeat their completed standalone numeric/cook gates.

Actual foreground FPS, whole-world scaling/coverage, continuously moving/HDR/
headset quality, native data ownership/parity and other original goal requirements
remain open. Shader assembly, Naga, native build, GPU dispatch, image, frame cost
and public delivery prove different things.

## Detailed Research History

docs/history/renderer-decisions-before-adaptive-2026-11-01.md preserves the full
pre-promotion ledger. Many receipts/prototypes live on research commit40840029,
branch codex/cohort-live-camera-20261031, rather than main. Resolve the named
commit and inspect later source/history BEFORE following a dated NEXT note.
A new date, branch, agent or different parameter is not a new method.
