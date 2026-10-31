# Relief Header Hoist Source Audit

## Scope And Decision

Read-only inspection of candidate source4e208b89, not a GPU experiment.
The proposed per-root header-validation hoist has no per-step work to remove.
Do not build another candidate or repeat the closed invocation-private cache
experiment on that premise. No shader, default, runtime or production change.

## Source Contract

- `shaders/webgpu/global-relief.js`: `globalReliefEnabled()` delegates to
  `globalReliefHeaderOk()`. `intersectGlobalReliefDistance()` checks enabled
  once before shell setup and the root-search loop.
- `globalReliefTraceSample()` and `globalReliefField()` do not call enabled
  or header validation; loop iterations therefore do not revalidate the header.
- `shaders/webgpu/ray-intersections.js`: generated body-hit and distance-hit
  wrappers check enabled to choose relief versus sphere, then call the checked
  relief entry. This is a duplicate entry guard, not validation per root step.
  Eliminating it would be a different, small source transformation with no
  measured benefit; it does not justify a long production compilation trial.

Reproduce with `rg -n 'globalReliefEnabled\(|globalReliefHeaderOk\('
shaders/webgpu -g '*.js' -g '*.mjs'`, then inspect the generated wrapper and
the trace loop. Inspect the generated specialized source before changing it.
The older private-cache and per-view certificate receipts remain distinct
closed experiments; this audit supplies no timing or numerical result.

## Runtime Limit

The user cannot bring the existing Chrome scene to the foreground now.
Do not request the same action again or use another automation path to bypass
the previous URL-confidence stop. Foreground camera/FPS acceptance remains
open. Offline captures cannot establish current interactive performance.
