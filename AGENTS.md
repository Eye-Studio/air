# Air Engine Working Guide

This repository is Eye-Studio/air: a browser WebGPU renderer, a Rust/wgpu
native frontend, and a game with lab, orbit, and Earth locations.

## Project Skills

Canonical skill sources live in `skills/`. Read the relevant `SKILL.md`
before making changes in its area; do not load every skill for every task.

| Area | Skill |
| --- | --- |
| RHI, bindings, render passes, Vulkan/Metal portability | `skills/air-render-architecture/SKILL.md` |
| Intersections, lighting, shadows, reflections, glass, path transport | `skills/air-light-transport/SKILL.md` |
| Camera optics, DOF, motion blur, temporal history, reconstruction | `skills/air-temporal-camera/SKILL.md` |
| FBX, UVs, materials, animation, character silhouettes | `skills/air-character-rendering/SKILL.md` |
| Lab/orbit/Earth, torus, coordinates, collision, controls | `skills/air-world-scenes/SKILL.md` |
| GPS/geography, imagery/terrain assets, world layer, Sun/Moon frames | `skills/air-geospatial/SKILL.md` |
| Multi-step tasks, Cursor delegation, integration and cost controls | `skills/air-agent-workflow/SKILL.md` |
| Jolt WASM/native, contacts, solver lifecycle, orbital shell | `skills/air-physics/SKILL.md` |
| Volumetric liquids, surface waves, water/glass optics, lake basins | `skills/air-water/SKILL.md` |
| Graphics regressions, console/GPU errors, performance evidence | `skills/air-render-validation/SKILL.md` |

Install personal copies with `./tools/install-project-skills.ps1`.
Edit canonical sources here, then explicitly use `-Update` to refresh copies.
The installer includes supporting files, not only SKILL.md. Use
`-Name air-render-architecture -Update` for a scoped refresh; unknown names and
conflicting destination files are checked before copying. Extra personal files
are never deleted. Resolve repository links from the active canonical skill
directory, not from the personal installation directory.

Keep reusable knowledge in canonical skills, not only chat history. Use
`skills/feature-map.md` to locate implementations and evidence. After a feature
change or discovery, update its skill/reference with the implementation,
invariants, verification and limitations. Separate main-tree implementation
from isolated candidates and build checks from runtime acceptance. Keep skill
entrypoints concise; link detailed evidence instead of copying entire logs.
Use the Feature Knowledge Contract in `skills/feature-map.md` when closing a
milestone. Include source paths, actual methods, invariants, reproducible
evidence and open limits. Promote reviewed discoveries from temporary worker
worktrees into tracked repository knowledge; do not leave them only in chat.

## Ground Truth

- Read `docs/engine-audit-2026-09-24.md` as a dated baseline, not a permanent
  description of current bugs. Recheck code before relying on a finding.
- The browser currently requires WebGPU; do not claim a WebGL fallback exists.
- Native currently uses wgpu 24. MetalFX is not implemented, and native does
  not yet have browser feature parity.
- Shader assembly success is not shader compilation, pipeline validation,
  visual validation, or a performance measurement.
- For graphics fixes, reuse the existing application tab when available.
  Record settings and inspect console, image, and frame time. If runtime
  verification is unavailable, state that explicitly rather than declaring
  a visual issue fixed.

## Basic Checks

```text
node native/tools/validate-pro-passes.mjs
npm run build
cargo check --offline --manifest-path native/Cargo.toml --bin gl-native
```

The first command checks assembly and unresolved function names only.
The Cargo build validates all active generated WGSL through Naga, but does not
execute GPU pipelines. Run `npm test` and the GPU precision page described in
`docs/world-precision.md` for large-world changes.
An offline dependency failure is an environment limitation, not
evidence that the code is broken.

## Agent Coordination

This workflow applies to NEW substantial tasks in this workspace as well as
goal continuations. Read `skills/air-agent-workflow/SKILL.md`; default to one
bounded Cursor worker at a time for implementation/review while Codex owns
architecture, integration and acceptance. Trivial changes need no paid worker.
Never claim delegation happened when no executor ran. Preserve the user's
cost-reduction preference without promising measured savings.
For geospatial and water tasks the user explicitly permits a dedicated subagent
on independent scoped work alongside Cursor. Start with one extra specialist;
read the routed skills and keep files/tasks disjoint. Updated user preference:
approximately one third of ALL worker-agent assignments use Codex, across all
domains, not just geography/water. The remainder use Cursor. This is not a
token/task-size ratio or a reason to spawn unnecessary agents.

For continued goal work, follow `docs/agent-workflow.md`. The user has authorized
delegation to Codex specialists and Cursor. At the start of a continuation,
read the short `docs/agent-status.md` handoff and the goal's acceptance gates;
avoid rereading the whole chronological goal log unless a specific gap needs it.
inspect `node tools/air-agents.mjs list` before starting another worker.
Delegate bounded independent tasks when useful; keep integration and shared
GPU contracts with the coordinator. Use project agents in `.codex/agents/`.
The user's cost priority is a 3-4x reduction in Codex usage: default to one
Cursor executor plus at most one independent Codex worker initially, compact reports and no paid
automatic retries. See the cost controls in the workflow before delegation.
Use the `air_cursor` MCP tools for Cursor, or the equivalent CLI below when
the current session has not loaded the new MCP configuration. Preserve the
original goal's acceptance gates in `docs/platform-parity-goal.md`.

## Public Documentation

The Cursor `air_docs` specialist maintains `website/docs/mechanisms.md`, built
into `/docs/` on airengine.tech. Every meaningful mechanism, setting, algorithm
or platform change must update its public article in the same delivery batch.
Include exact controls, data flow, performance costs, dependencies, source links
and limitations. Distinguish shipped behavior from isolated research. Never
publish internal logs, credentials or private network details. Delegate one
bounded docs batch per milestone, not a paid invocation per keystroke. Review
source claims, run public-docs tests, and publish through normal gated delivery.
If Cursor fails, do not retry automatically or claim its work completed.
