# Existing Terrain LOD Recovery

Read-only recovery, no new implementation/compilation/GPU/browser work. Existing
branch `codex/relief-lod-fixed-bound-image-20261104`, HEADb7bc5d827, advanced
beyond the older cf2d28187 sampler-only milestone. Do not recreate those samplers
or merge the entire old branch into current research/main.

Authoritative historical docs at that HEAD:
`docs/selected-lod-fixed-bound-2026-11-04.md` and
`docs/selected-lod-trace-2026-11-04.md`.

Current terminal gates from independent audit and direct Git inspection:
- Selected-field GPU tracing reduced field evaluations38.8%, but timing was
  below the protocol's minimum duration: no qualified speedup.
- Canonical-normal policy passes five front views and L0 limb; L1 limb normal
  P95 remains10.60775deg versus5deg gate. Decimated normals fail front-L1 color.
-24captured outside-ROI mask disagreements were canonical192-step exhaustion,
  not demonstrated LOD holes. Twenty other mask disagreements are unclassified.
  Do not force new geometry to reproduce canonical false misses or repeat the
  unchanged24ray/sevenimage experiments.

Recover scoped components, not raw sampler qualification:
`engine/terrain/fine-relief-render-lod.mjs`,
`engine/terrain/fine-relief-lod-trace-packet.mjs`,
`shaders/webgpu/fine-relief-lod-sampling.mjs`,
`shaders/webgpu/fine-relief-lod-trace.mjs` and
`tests/helpers/relief-lod-image-metrics.mjs`.
They are NOT present in current main and NOT ordinary runtime features.

Next real boundary: grazing-aware primary geometry admission with conservative
displacement/normal/hit limits, preserving canonical normals and detailed/L0
fallback where unresolved. Centre distance alone is not whole-region quality.
Keep source identity, geometry/error sidecar and primary source capability in
one atomic publication/history transition. Existing16F32 trace config is NOT a
production GPU ABI. Physics/contact geometry stays canonical.

Primary pixel error does NOT admit Sun/headlamp/specular/refraction/atmosphere
visibility simplification: their footprints and distant blockers differ. Thus
primaryLOD is not established as a fix for the96ms grazing-atmosphere case or
the reported browser3FPS. Canonical root-bound source ownership remains a
separate problem; do not raise iteration budgets or silently erase blockers.
