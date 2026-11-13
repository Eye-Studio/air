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
