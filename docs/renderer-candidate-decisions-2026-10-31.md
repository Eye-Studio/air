# Renderer Candidate Decisions

## Current

Public844e8348: strict adaptive dry-Earth source policy + canonical aerial reuse.
Prior77a41f30: guarded parent Solar reuse. Receipts:
docs/adaptive-relief-default-2026-11-01.md and
docs/solar-parent-release-2026-11-01.md. These are small published steps, NOT
the full performance goal,100FPS, native parity or instant shader compilation.

Production shader formulas/resources are shared; default selection and owned
publication must remain separate from pure WGSL generation. Missing/unknown
data stays full. No new passes solely to make source files shorter.

## Do Not Repeat

| Method | Actual Result / Constraint |
| --- | --- |
| Fresh full angular atmosphere table, demand-gated Specular only | CLOSED current fixed same-owner C/R/C41.222/46.334/41.419ms. Producer5.439ms versus Solar saving~.393ms; no threshold/name/texture-size unchanged retry. Receipt specular-sky-runtime-2026-11-02.md. DefaultOFF/no promotion. |
| Inlined screen-hit-first Specular geometry | CLOSED researcha680d5aa: fixed C/R/C41.452/47.841/40.960ms, Expand8.159/14.483/7.930ms. No unchanged march/tolerance/name retry. Receipt on that revision: docs/specular-screen-geometry-contract-2026-11-02.md. |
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
