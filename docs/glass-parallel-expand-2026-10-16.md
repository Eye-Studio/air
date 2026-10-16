# Independent Glass Expansion Lanes

UPDATE: actual production scene trial was NOT promoted; both trees were
restored to serial scheduling. See `glass-parallel-scene-rejection-2026-10-16.md`
for fresh paired timings, image/HDR comparisons and restoration hash evidence.

## Hypothesis And Source Boundary

All-tile attribution in `glass-all-tile-profile-2026-10-16.md` measured
15.605ms in glass expansion at 640x360. Three parent rays per pixel are
independent. `tools/glass-parallel-expand-candidate.mjs` replaces only the
serial parent loop with `gid.z`, guarded by both capacity3 and active legCount.
Workgroup size stays 8x8x1 (implicit Z=1 is equivalent); the dispatch needs
three Z workgroups. Each invocation owns exactly one parent, reads only base
and invokes the unchanged prepared expansion helper. No shared write to base.

This is an ISOLATED CANDIDATE. Production builders, browser dispatch manifests
and native generated stage depth remain unchanged. Do not promote just the
shader without explicit matching host depths. No optics/helper/ABI changes.

The diagnostic runner now recognizes `glass-continuation-probe-v3` with existing
480B inputs /3024B records and mandatory dispatch_z `[1,3,1,1,1]`. Legacy v2
still rejects extra lanes. These are fixture protocol depths, not production
stage metadata. Eight runner unit tests pass; graphics-only build intentionally
does not prove default-Jolt application parity.

## Compile Evidence

Selected source captured with production factory/layouts:
`node tools/export-pro-shaders.mjs .air-agents/releases/ground-ui-20261013
.air-agents/glass-parallel-baseline-20261016`.
Candidate generated into `.air-agents/glass-parallel-candidate-20261016`.
Actual candidate glassExpand SHA256:
`2ee24c535cb6c35ad7356a9f2852133a92ba155911adf1c15c1d831f6611fe4c`.

Pinned wgpu24 real pipeline checker, RTX3060Ti Vulkan617.42: module54.023ms,
pipeline6243.808ms PASS. Naga24 module validation also passes. These are compile
and layout results, not dispatch/numeric/image/frame-time acceptance or a cold
cache startup promise. A requested DX12 run was rejected by this checker before
adapter creation because it supports Vulkan only; no DX12 evidence was obtained.

Two candidate transform tests pass against primary and selected roots. They
reverse the exact scheduling-only delta, compare original generic and prepared
helper bodies, require early guards and reject changed call/workgroup policy.

## Controlled GPU Dispatch

Codex worker Pauli implemented the distinct-input witness, scoped to
`tools/glass-parallel-expand-fixture.mjs`, its test and fixture notes. Coordinator
reviewed the source and executed actual RTX3060Ti Vulkan dispatch:

- Positive: all1480 cases PASS (370 original cases at each legCount0..3).
- Wrong-source negative: case740 fails, actual0.15297656 vs0.26224127.
- Wrong-destination negative: case740 fails with the same distinct numeric gap.
- Missing-lane negative: case740 fails, actual0.21995999 vs0.26224127.
- Original tolerance unchanged: about0.000003787 for the reported component.

Each source leg selects a different original case; CPU oracle independently sums
original per-leg expected values, GPU reference runs generic glassShadeLeg on
unprepared inputs. Candidate prepare only resolves leg0; inactive parents retain
poison checked during composition. Negatives retain both original oracles.

Runner v3 permits up to2048 cases for the four-block witness; all legacy formats
keep512. File/shader size and checked allocation limits remain. The initial
1480-case run was correctly rejected by the old512-case cap before dispatch;
the v3-only bound was then added and the positive/three negatives executed.
Coordinator Node tests:13pass across candidate, fixture and prepared policy.

These local fixture tools depend on existing primary native fixture WIP not
published with the scoped shared-source branch. Do not claim clean-branch
reproducibility of this GPU witness. Only the isolated production-capture
transform/test are included in that source milestone.

## Open Gates

The controlled witness passes but is not the actual production entrypoint with
real geometry or tiled records. Next are production host depth contracts,
actual scene image/HDR comparison and ordinary/all-tile timings are required.
No performance improvement or public deployment is claimed here.
