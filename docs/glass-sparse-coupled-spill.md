# Sparse surface with implicit floor and actual Jolt pour

## Current Evidence (2026-10-05)

`tests/glass-coupled-pour-browser.mjs` accepts `surface=sparse`, selects the
132B sparse feedback ABI consistently for initial and per-frame reads, loads
shared topology/geometric sources and reports occupied tile counts. Physical
483particles, fixedStep,631glass quadrature and implicit floor are unchanged.
Grid pitch remains authored; no particle deletion/coarsening or budget increase.

Existing IAB2/tab14/source4176:
`/tests/glass-coupled-pour-gpu.html?implicit=1&surface=sparse&duration=10`.

First actual run fails step727/6.058333s, root0/surface5. Retained publication:
1432tiles/1043928nodes. All483particles/0.247296kg preserved,467touch floor,
0below-floor. Simulation ratio0.18773 before rejection. At5s:956tiles/696924nodes.
Final-source rerun after owner lifetime fixes fails step708/5.9s, root0/surface5,
retained1427tiles/1040283nodes.483particles retained/0below-floor, ratio0.18236.
No console/GPU errors in either run. This is failed requested10s acceptance,
not successful sparse gameplay, optical puddle/mass, FPS or native evidence.

Dense opt-in failed around4.89s and0.29x (`glass-implicit-floor-scene.md`).
The sparse candidate extends the observed range slightly but is slower and still
near its1048576node capacity. Surface5 includes budget rejection; the retained
header is the previous accepted publication, NOT the exact next required count.
Do not claim a specific next tile count from retained metadata.

## Lifecycle Fix

`rhi/liquid-sparse-surface-gpu.mjs` now destroys temporary uniforms before
removing them from ownership, attempts all resources independently, tracks
successful child retirement and preserves failed resources for retry. Failed
unsubmitted encoder cleanup retains an error retirement hook and original cause.
Uniforms enter ownership before submit; a synchronous submit error is treated
as uncertain execution, requiring a fence before freeing. Initialization
preserves original error/inherited cleanup and exposes retry ownership.
Device-loss cleanup errors do not become unhandled rejections; dispose retries.

Cursor b2721b03 read-only review118.096s/no edits/no violations found these
parent ownership defects. Independent Codex Lagrange source review and four
executed failure regressions found no additional parent issue. Child factories
still swallow their own internal destruction errors; this remains a separate
known limitation, not solved by the parent's retry tracking.

`node --test tests/glass-sparse-runtime.test.mjs`:26pass. Full `npm test`:
1718pass/0fail/43.097s. Build app.eb42918863.js/character.712edd1818.js passed
(dirty local, not public). GPU rerun above exercises final source pipelines;
tests/build alone would not establish this.
Evidence `.air-agents/glass-implicit-sparse-pour-before-cleanup-20261005.json`
and `glass-implicit-sparse-pour-final-20261005.json/.png`.

## Next Actual Delivery Gate

Do not enable sparse by default or raise its reserve as a water fix. Reuse
existing mass-cap/isolated-drop work with explicit optical gates, and implement
mass-aware pooled thin film so far-apart drops do not require bulk3D tile fields.
Current analytic tag path still builds topology from every solver particle:
excluding drops from scalar evaluation alone does not remove their tile costs.
Any active/topology filtering must preserve classification dependencies, full
particle/component identity, zero-coarse/all-isolated publication and atomic
joint acceptance; never hide liquid by dropping referenced components.
Force cost also needs indexed real dependencies with padded4h closure.
Prove visible conserved water/puddle and near-realtime cadence, then native.
Original world/geo/audio/platform/full-refactoring goal remains open.
