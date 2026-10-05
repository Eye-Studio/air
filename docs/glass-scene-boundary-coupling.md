# Ordinary glass boundary coupling candidate

2026-10-05. Source integration and diagnosed runtime limits, not a delivered
pour/puddle/performance or public game release.

## Entry Point And Implementation

In the ordinary Glass scene select the experimental glass+floor boundary button,
or use `?glassRigid=1&glassBoundary=1`. It enables real Jolt and excludes the old
`glassCapillary=1` model. Default stays off until delivery gates pass. Host source
is `env/browser/glass-liquid.mjs`; all seven compute modules load from the shared
shader directory. Scene authors provisional coefficients in
`engine/game/glass-liquid-scene.mjs`, not platform-specific shader literals.

`rhi/glass-liquid-runtime.mjs` creates631 glass quadrature samples using the
existing volume-weighted authoring and accepts single horizontal-floor substeps.
`rhi/glass-mixed-boundary-runtime.mjs` stages the adaptive floor, merges the fixed
glass prefix, queues it before the physical root, and owns fenced temporary
retirement. Production does not read particles or active boundary counts back.
Motion packets use the exported production validator before floor submission.

Separate immutable contact and capillary captures must both pass before rigid
commit. `engine/game/glass-reaction-merge.mjs` checks frame/body/solver identity,
accepted flags and solver-origin moment reference, rejects overflow, rounds the
sum to the existing f32 feedback ABI, then applies exactly one rigid reaction.
The initial actual run caught f64 sums rejected by Jolt's f32 contract; the
fractional regression now covers this, without weakening the consumer.

Retirement captures its resource set before the fence so an older completion
cannot free newer snapshots. Uncertain submission/fence retains ownership.
Initialization preserves inherited cleanup even if the helper did not return;
frozen/primitive errors expose wrapped retry ownership. Persistent mixed-buffer
destruction retries only unsuccessful resources. Codex Hilbert identified both
cleanup leaks; coordinator fixed them and added executable fault regressions.
Cursor8fa107a8 completed257.98s/three allowed files/no violations and supplied
browser/merge integration. Coordinator added boundary-retirement acceptance.

## Actual Runtime Evidence And Failures

`/tests/glass-coupled-pour-gpu.html?duration=5&boundary=1` runs483 particles,
Jolt lift/quarter-turn/hold, mixed conservative energy, physical contact/density
feedback and ordinary dense publication. Reads at checkpoints/failure are
diagnostic-only. It records simulation/wall-time ratio, not GPU-only timing.

Reserve8192 failed around3.05s:8260 unique floor samples,94,372resident candidate
records, floor failure1, root rejection1, energy rejection1. All483particles
retained, no floor penetration. Source diagnostic exposes the first word of
`selectionCounter`, not an accepted active count; failed staging must remain
unusable. Evidence `.air-agents/glass-mixed-floor-budget-20261005.json`.

The measured reserve increase to16384 also failed: step396/3.3s,
16,522unique samples exceeded16,384. Simulation ratio0.4302x before rejection;
earlier8192 runs around0.48x. Evidence
`.air-agents/glass-mixed-pour-reserve16k-20261005.json`. Merely increasing budgets
does not meet scalability/performance, and the global65536 combined-count bound
prevents treating arbitrarily scattered floor voxels as ordinary particles.
Do not weaken rejection, coarsen details, lose particle mass or repeatedly
raise capacity and call the issue solved.

The ordinary scene loaded through the existing menu on source4176/IAB2/tab14.
Both experimental buttons present, real glass image inspected at256x144;
about39-40completed renders/s, host update+queue+feedback25.8-27.2ms and
draw+queue18.6-21ms, substantial dropped simulation time. Source page has no GPU
error, but existing unrelated FBX warnings remain. Saved paused witness:
`.air-agents/glass-mixed-ordinary-scene-20261005.png`. This is startup evidence,
not a matched FPS improvement or correctly conserved optical liquid volume.

## Checks And Next Gate

Full1664JS tests/zero failures,39.929s; build and Pro assembly pass. Assembly
is not native pipeline execution. Mocks cover deferred retirement in both
orders, failed fence/retry, uncertain submit, inherited cleanup for mutable/
frozen/primitive errors, persistent destruction retry, source query conflicts,
invalid motion/floor/multi-step rejection before staging, and actual host
capillary/boundary-fence rejection preventing rigid commit/reaction application.

Next replace the globally growing floor-voxel representation with a bounded
local/analytic half-space formulation that preserves the existing weighted
energy and real fluid/glass gradients; verify against the independent oracle
before adoption. Separate physical cohesion/contact-angle calibration from
optical spill reconstruction, wetting, thin-film conservation and visible
puddles. Repeat full real pour and matched simulation/render timings. Native,
public release and all original water/geography/audio/platform gates remain
open. No Telegram diagnostic or public deployment accompanies this candidate.
