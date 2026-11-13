# Solar cost ablation preparation

`tools/helpers/atmosphere-solar-ablation.mjs` derives two diagnostic sources
from authenticated canonical RGB atmosphere code. It is tools-only and is not
registered in the renderer, game settings or native shader generation.

- `visibility-bypass` removes only the terrain/body shadow query in
  `opticalDepthToSun`; shell intersection and four density samples remain.
- `unit-solar-transmission` returns zero optical depth; the twelve ordered
  view-density/extinction/scatter steps remain unchanged.

Both deliberately change lighting. They are NOT valid optimizations or quality
references. A timing difference can include compiler/occupancy/branch effects;
do not subtract it as an exact isolated traversal instruction cost.

Three tests verify unchanged view integration, retained density work in the
first mode, rejected source drift and both actual atmosphere entry closures
through local Naga. Command: `node --test tests/atmosphere-solar-ablation.test.mjs`.
No GPU timing has run for these variants. Next requires identical captured
resources and balanced canonical/diagnostic cohorts at the observed788x559
target, without history reuse. Preserve independent output targets and source
provenance; never accept changed-image results as a rendering fix.

This avoids repeating global-gather/cooperative schedules already rejected.
See `solar-history-observed-view-2026-11-13.md` for baseline pass costs and
`atmosphere-bounded-cooperative-result-2026-11-12.md` for prior schedule evidence.

## Prepared GPU Adapter

`tools/helpers/atmosphere-solar-ablation-device.mjs` compiles alternate pipelines
with the canonical explicit layout and substitutes only its atmosphere pipeline.
No resources or history are added. Driver flag `AIR_SOLAR_ABLATION_RHI=1` requires
the isolated observed-size normal-clock setup. Sequence C,V,U,U,V,C retains
12 warmup and24 measured frames, separate images/HDR and uniform snapshots.
The actual run is now terminal. Four source/adapter/Naga tests pass.
Independent route review found
no concrete bug. Prepared count alone is not a dispatch-substitution witness;
inspect source provenance and captured output differences before interpretation.

## Completed Observed-Size Run

Owned child23072 exited0 after310.141441 seconds, no deadline or GPU errors.
Raw archive: `evidence/solar-ablation-observed-20261113/gpu.zip`.
The unchanged12886552-byte field is SHA-referenced to the previous
`evidence/solar-history-observed-view-20261113/gpu.zip` (verified byte-identical).
Six12warm/24measure cohorts at788x559, with advancing time/tick:

| Mode | Frame medians ms | Atmosphere medians ms |
| --- | --- | --- |
| Canonical | 59.310080 / 59.441152 | 30.015488 / 30.015488 |
| Visibility bypass | 30.343168 / 29.491200 | 0.262144 / 0.262144 |
| Unit solar transmission | 29.556736 / 29.163520 | 0.065536 / 0.065536 |

All124 packed words match across measured frames except advancing time3/tick123.
Canonical and visibility-bypass stored HDR and display bytes match in THIS view;
unit transmission differs. This does not prove all canonical queries were
unoccluded or permit globally removing visibility: rounded cancellations and
different compiler/branch work remain possible. Adapter source review and mode
timings support dispatch substitution, but no independent substitution counter
was recorded. Both canonical endpoint captures agree, as do repeated variant
hashes. Independent report test rechecks cardinality, raw times, uniforms and
retained HDR hashes; no quality/performance production acceptance is granted.

Next target is a conservative query acceleration/coverage proof. Global relief
already has an outer-height shell in `shaders/webgpu/global-relief.js`; do not
add a redundant broad sphere shortcut or confuse parent/global bounds with
complete local-patch coverage. Startup remains unresolved (SpecularLighting
103.168 seconds). No production or browser FPS improvement shipped here.
