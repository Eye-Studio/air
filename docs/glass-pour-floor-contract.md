# Glass Pour Floor Publication Contract

Diagnostic-only contract for `tests/glass-pour-gpu.mjs` on production main.
Does not change physics, render paths or quality settings. Not an experimental
floor-voxel puddle implementation.

## Upstream Ownership (assert only available witnesses)

| Witness | Owner | Available to pour page |
| --- | --- | --- |
| World floor height / enable flags | `engine/water/floor-packet.mjs` via motion float11/15/23; scene default in `engine/game/glass-liquid-scene.mjs` | Yes (`scene.floorY`, packed controls) |
| Committed particle positions | Fluid root transaction (`rhi/glass-liquid-runtime.mjs` / liquid-fluid) | Yes (diagnostic readback) |
| Particle floor contact count | CPU census: `y <= floorY + radius + geometricTolerance` | Yes (`onFloor`) |
| Outside-vessel floor particles | Same census vs posed vessel interior | Yes (`outsideVesselOnFloor`) |
| Co-located committed field below iso | Inside-grid `fieldAt` at those particles, `< iso` | Yes (`colocatedOutsideVesselFloorBelowIso`) |
| Published surface header/pose/clock | Surface owner field header; renderer must use this, not the live vessel handle (`docs/glass-liquid-runtime.md`) | Yes (`decodeGlassGpuFeedback`) |
| Independently known expected clock | Scheduled committed frame step/time `(frame+1)*dt` (or immutable generation when owner exposes one) | Yes when schedule/generation known; else unknown |
| Surface status flags / written nodes | `surfaceStatus[0]` / `[1]` in feedback words | Yes (success decode or `rejectedFeedback`) |
| Finite published scalars | Field readback node loop | Yes (`finiteNodes`) |
| Domain overflow estimate | CPU support bounds vs `nodeCapacity` on reject | Yes (`approximateMinimumNodes`) |
| Rendered puddle / optical mass | View/optics graph | **No** in this diagnostic |
| Frame timing / gameplay FPS | Host perf / GPU timestamps | **No** here; require a separate measurement |

On surface rejection, `liquid-surface.wgsl` restores the frozen prior publication.
That retained coherent view is **not** a fresh commit for the current pour frame.
Rejected paths must not invent co-located field zeros; omit those counts as null.

## Classifier

Pure helper: `tests/helpers/glass-pour-floor-contract.mjs`.

Priority: **overflow → deferred-work → partial/stale-publication → zero-floor-witness → committed-fresh-finite-floor-geometry**.

- **committed-fresh-finite-floor-geometry**: `onFloor > 0`, at least one co-located inside-grid committed field sample below iso at a finite floor particle outside the posed vessel, flags clear, written nodes complete, all published nodes finite, published clock matches an independently known expected frame step/time. One checkpoint with this class is **not** pour completion.
- **partial-or-stale-publication**: rejection without overflow census, stale or unknown freshness (`expectedClock` missing ⇒ unknown, not success), vessel-only field (`onFloor > 0` but co-located outside-vessel below-iso count is 0 or unknown), or non-finite/missing geometry.
- **overflow**: `approximateMinimumNodes > nodeCapacity` (historical pour domain growth failure).
- **deferred-work**: incomplete written-node census or explicit deferred flag.
- **zero-floor-witness**: publication looks fresh/finite but `onFloor === 0`.

Raw counts are preserved verbatim; unknown witnesses stay null. A geometry class is
**not** rendered-puddle, mass, or pour-complete proof. `assessGlassPourCompletion`
requires finished trajectory plus committed-fresh geometry and no latched failure.
Visual acceptance needs an actual image; performance needs separate frame timing.

## Causality And Latch

- Geometry success requires a positive outside-vessel co-located floor field witness
  **and** a known-fresh finite surface commit (never `expectedClock === published clock`
  tautology).
- `createGlassPourFloorFailureLatch` keeps the first overflow/partial/deferred failure;
  a later retained coherent-looking publication cannot clear it.

## Checks

```text
node --test tests/glass-pour-diagnostic.test.mjs
```

GPU/browser pour execution, image gates and measured frame cost remain OPEN and
are outside this pure-classifier strengthening.
