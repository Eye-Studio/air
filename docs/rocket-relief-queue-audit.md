# Rocket relief queue audit (2026-11-18)

## Verdict

Production `queued` at ~136s is a **live migration wait behind foreground compiler admission**, not ready/stale telemetry and not QA cohort suppression. `single-point-v3` remains published; `point-pair-v3-v4` is requested but its bank is not ready.

## Evidence used

- TEMP `%TEMP%/rocket-production-terrain-profile-2026-11-18/results/summary.json` + `core-ready-steady.json` (rev `4ad0fff26…`, dirty=false).
- First scene ~11.8s: `current=single-point-v3`, `requested=null`, `state=unrequested`, schema3.
- Steady ~136.6s / boot 24/24 core ~121s: `requested=point-pair-v3-v4`, `state=queued`, schema still3; GPU n=120 lit; Specular absent; HUD optional “Shader queued: trace…”.
- `renderer` null on CDP path → no `waitingFor` / `preparation[]` in TEMP (only coarse fields from `env/browser/app.js` framePerf context).

## Source paths (state machine)

| Role | Path |
| --- | --- |
| Policy | `env/browser/relief-source-policy.mjs` (`preferPointPair` default false) |
| Rocket admit | `env/browser/app.js` (`ordinaryAdaptive` for earth/rocket dry; **no** `preferPointPair:`) |
| Packet select | `engine/terrain/relief-source-capability.mjs` (adaptive: v3→single, v4→pair) |
| Status / queue | `rhi/webgpu-pro-pipelines.js` `getReliefSourceStatus`, `foregroundBlocked`, `ensureReliefBank`, `requiredCloudPasses` |
| Migration trigger | `rhi/webgpu.js` `prepareGlobalRelief` → `prepareReliefSourceCapability` |
| FG holders | same: `retainForeground` / `compileReflectionPasses` `foregroundScope` / `setLocalShadowRocketMethod3Demand` |
| HUD wording | `env/browser/progressive-core-status.mjs` (target-bank `preparation` queued ≠ active leaf) |
| Guard | `tests/progressive-core-policy.test.mjs` forbids wiring `preferPointPair` in app |

`state==='queued'` iff requested, bank not ready, and `foregroundBlocked()` (`!transmissionObserved || foregroundPreparations.size>0`). Else would be `compiling`. Background pair jobs use `isBackground` when `bank !== activeBank`.

## Hypotheses

| # | Claim | Call |
| --- | --- | --- |
| H1 | FG starvation (reflections / method3 / active-bank compilePromises) blocks pair bank | **Leading** — matches `queued` not `compiling` after core ready |
| H2 | Mid-migration compile cost only (~280s prior RHI) | Partial — explains duration once compiling; not the `queued` encoding |
| H3 | Deliberate QA suppress (`reliefSourceCohorts=0` / precision) | Reject — URL `airengine.tech` + ordinary adaptive |
| H4 | Stale ready telemetry | Reject — current≠requested, schema3, not ready |
| H5 | Transmission gate | Unlikely dry Rocket (`capable` false → lazy off; would set `waitingFor=first-transmission-observation`) |
| H6 | Prefer-pair bootstrap missing | True but intentional; causes v3→v4 migrate, not alone `queued` |

Target-bank `trace` queued is expected admission telemetry (`notePreparation` before enqueue); do not treat as the active compiler leaf.

## Prod vs checkout

Worktree HEAD (gitdir): `549a6c36813ab4a6aa071c189eff03029230f4bf`. **Shell/git/WebFetch blocked** here → no file-level diff vs `4ad0fff26`. Focused CPU tests **not run** (same block). Unresolved gate: prove identity of the listed paths at prod rev.

## Discriminating next probe (no code)

Re-capture same production Rocket CDP after core ready; evaluate once:

`rhi.getReliefSourceStatus()` → `waitingFor`, `preparation[]`;
`getReflectionCompilationStatus()`; method3 prepare/ready;
whether any active-bank `compilePromises` remain.

- `waitingFor==='active-image'` + target rows `queued`/`preparing` while FG holders busy → confirm H1.
- `state==='compiling'` / `waitingFor=null` with advancing preparation → H2; 136s was early.
- If only coarse context available, extend that probe export (then tests) — do **not** enable `preferPointPair` (rejected by pair-bootstrap / progressive-core policy).

## Unresolved runtime gates

GPU/live re-sample; git path diff; CPU tests; MetalFX/N/A.
