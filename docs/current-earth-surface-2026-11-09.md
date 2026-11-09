# Current Earth Surface And Composed Visibility

## Shared Construction

`engine/terrain/relief-terrain-patch.mjs:createReliefTerrainPatch` now owns the
shared geographic sampler -> mesh encoding -> manifest -> runtime-patch chain.
It takes engine API ports, body, owned relief sampler, coordinates, geometry
policy and cancellation; it imports no host/browser IO. Browser initial Earth
and shared moving-relief residency both consume this function. Defaults remain
512m half-extent and16m spacing, or4m with actual point detail. Moving residency
preserves its previous extent and spacing/min4 policy. Cancellation and errors
propagate before publication. No rendering algorithm or quality was reduced.
`env/browser/global-relief.mjs` only exposes the engine helper to the classic
host. `tools/stage-relief-qa.mjs` includes the new transitive source.

## Correction To Prior Diagnostic Interpretation

`globalReliefField` queries binding18 ONLY. The actual composed body query
masks background roots within valid resident binding16 footprints, including
valleys below background, then chooses the nearest remaining background or
resident triangle root. CPU `localSurfacePoint` uses those resident triangles.
A signed background residual alone cannot establish resident-floor clearance.
Do not add an arbitrary lift to fix the old negative residual diagnostic.

`tools/helpers/current-earth-surface-fixture.mjs` now uses actual current shared
loader/construction/scene/uniform-packer paths and a file-only bounded IO port.
One fresh payload supplies both resident mesh and global packet. It authenticates
overview, fine manifest/four tiles, retains all receiver positions, and subtracts
one F64 origin before F32 packing. Camera altitude343.0048507703468m is derived
from current coordinates, not transplanted from the old370m capture.

The tile pack is a mounted permanent asset directory on this workstation. Its
exact resolved root gets its own bounded asset fetch port; the repository
port's junction-escape protection is not disabled. The requested point service
returns404 in this file host. The ordinary loader explicitly retains the real
ETOPO60s field, with `pointDetail:false`; this is NOT GLO30 acceptance or a
diagnosis of production service availability.

## GPU Evidence

`tools/current-earth-surface-gpu.mjs` selects the canonical shared composed body
query without rewriting its root/mask/triangle functions. At5unchanged receivers,
778rays exercise256cosine directions plus up/down at3house floor points and
up/down at exact-floor/below-floor controls. Independent F64 resident-mesh ray
queries are compared against GPU resident roots, including controls, with
2mm+3e-6*distance tolerance. This is a sampled check, not a universal bound.

Accepted evidence: `docs/evidence/current-earth-surface-20261109`.
Owned D3D12 child10664 exited0 in22.0577106s under6GiB/120s caps, errors0.
All778 resident references match; up/hemisphere body queries miss for the actual
three ETOPO receivers. Downward composed roots are .005000039/.005000102/
.004999902m against CPU.005m. The below-floor upward control has1m resident/body
root, background~.98444m and mask1: resident replacement is exercised, not
assumed. With binding16 absent, all resident roots miss and every mask is0.

Each pass poisons its output withNaNs before dispatch; every record must be
finite with alpha1. Pure gates reject stale resident bytes in the absent pass,
missing replacement witness and CPU mismatches. Reports are saved before the
acceptance assertion, and failed acceptance exits nonzero. Archive tests pin
all source/input/output bytes, rebuild actual input binaries including signed
zero, and independently reconstruct the gates from raw readback.

Initial child19620 exited0/37.4002021s with matching observations but its
unpoisoned control and nonfatal reference flag were insufficient acceptance.
The complete initial archive remains separately marked rejected. It was not
silently repinned as the accepted run.

The accepted diagnostic pipeline creation itself took21.0346s; initial27.4918s.
No cache was cleared and these are not controlled cold/warm or production-stage
timings. This combined diagnostic is NOT evidence of fast shader startup or
100FPS. Naga success and actual dispatch are separate recorded checks.

## Verification And Remaining Work

Full Node5590pass/38skip/0fail118.512s, then15focused tests after mandatory-gate
and archive additions. Web buildPASS131.4s, app.3f71e949a5.js and
character.68dffaec5a.js (dirty702663f72 snapshot). Independent review found the
three diagnostic gating defects above; fixed before accepted execution.
No Cargo generation, ordinary browser image/FPS, native execution or new public
deployment. This is refactoring plus actual composed-surface evidence, not a
delivered visual/performance fix.

Next use this coherent surface snapshot for source-derived spatial/angular sky
interpolation qualification and frontend lifetime integration. Retain actual
resident replacement semantics; add actual point/camera source generations
before claiming those cases. Physics, clouds, optics, water, XR and all other
requirements of the full active goal remain open where previously unaccepted.
