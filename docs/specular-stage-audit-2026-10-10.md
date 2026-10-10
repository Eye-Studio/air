# Specular Night Stage Audit

## Runtime Reproduction

Current public ea06dff4, app780159d827/characterb438c2262a, same IAB2/tab19.
Normal Lake, local night 2026-10-10 around21:06, close third-person camera,
FOV55, mono/automatic character, Pro/analytic shadows/reflections/reflection
shadows ON, Jolt geographic terrain active/waits0, all groups warmed.
GPU12.39/p9512.85/n120; specular5.31/p955.70 ms, CPU9.30/p9510.51,
packet4.30. Not M4 or causal comparison with deterministic QA views.
Saved primary ignored specular-night-20261010/grouped.png/json before reload.

Existing `gpuStagePerf=specular` selects split-pass diagnostics in
`rhi/webgpu-glass-transport.js`, retaining tile-major prepare/expand/light/compose
dependencies and quality. Requires framePerf=1/gpuPassPerf=1. It is evaluated
at transport creation, so current route change reloads the same tab. Reload
reset FOV120; FOV55 restored through settings. Camera/date/random state differ;
split-pass overhead means this is stage localization, NOT matched speedup.
Do not count core-only startup or unset samples as full rendering capacity.

Public split run later measured GPU9.11/p959.44/n120; prepare0.33,
expand0.72, lighting0.26, compose0.52ms. This is a different camera/date from
the grouped5.31ms record, not evidence of a scheduling speedup.

## Live Scheduling Diagnostic Candidate

The private candidate adds an explicit boolean override to the transport
encoder, forwarded only for specular by webgpu-frame-targets.js. webgpu.js
owns the selected mode; changing it requires both profiling flags, actual
timestamp-query support and an idle, undisposed RHI. Ordinary rendering keeps
its existing schedule. No shader arithmetic, ABI, samples or quality changes.
app.js exposes grouped/split pressed-state buttons only when this diagnostic
capability is available. The same device, pipelines and scratch allocations
are retained. Rolling frame histories are NOT reset, so allow fresh samples.

Executable tests cover the actual four-stage specular manifest, identical
tile/dispatch sequences and allocation counts across grouped/split/grouped,
actual DOM click handlers/pressed states/removal, and actual RHI setter guards.
Full suite983PASS/one explicit GPU skip; assembly11PASS. Initial local build
app.ccdefeea7a.js includes the switch but predates the tighter capability gate;
do not claim that gate runtime-tested from this older loaded bundle.
Local same-tab startup finished every enabled group by18:34:16.680Z.
Latest served build app.bf60ce528a.js includes the stricter gate, but the live
tab intentionally retains app.ccdefeea7a.js while compilation is in progress.
Actual grouped button click sets aria-pressed=true without errors or reload;
the warmed live sequence then verified actual active transport scheduling:

| Mode | GPU median/p95 ms | Specular median ms | CPU median ms |
| --- | --- | --- | --- |
| grouped | 7.67 / 8.00 | 1.97 | 9.20 |
| split | 7.86 / 8.20 | prepare0.33 + expand0.72 + lighting0.26 + compose0.52 | 9.55 |
| grouped return | 7.80 / 8.13 | 1.90 | 9.20 |

Each n120. Same device/pipelines/view/FOV55; automatic pose/night clock continue,
so this is a bounded scheduling diagnosis, not exact frozen-image acceptance.
No observed console/GPU errors; grouped label disappears in split and stage
labels disappear on return. No large scheduling win: retain ordinary grouped
default. Investigate expansion/data traffic, not a speculative schedule switch.
CPU shadow BVH subset remains4.00ms within packet4.30ms, not additional totals.
Primary ignored evidence specular-night-20261010/live-{grouped,split,
grouped-return}.{png,json}. Loaded old capability gate explicitly noted above.
Not M4/all-scene100FPS, native parity or overall Lake lighting certification.

## Independent Source Findings, Not Implemented

Codex Carson readonly review on clean36771106, completed/closed, no source edits
or runtime claims. Current specular builder is unchanged from the public tree.
Source `shaders/webgpu/ray-specular-transport-builder.js`:

- Prepare writes complete192B base for every pixel, including non-specular and
  applyReflection=0. Conditional store candidate requires isSpecular guard before
  all aggregate reads; specular-inactive must retain applyReflection/baseColor.
- Compose calls specularStageMix with a complete1024B storage pixel. That helper
  binds base before marker test. Logical guard placement and actual compiler
  memory traffic are different; GPU evidence needed before claiming cost.
- Expand stores complete1024B record although helper changes only parent816B.
  Preserve header/base ownership if isolating parent stores.
- Ordinary parent consumes reflected96B, waterMode, rayCount and leaf0; untouched
  other leaves/exiting/fresnel could remain poisoned only behind mode guards.
  Keep rayCount because select eagerly evaluates its numeric conversion.
- Water expansion must retain all used leaves and waterMode/exiting/fresnel/
  rayCount/reflected.t. Colors may be omitted only with proven full replacement.
- Stored base.rd and leaf.inWater have no current consumers; omit stores only
  after separately proving references and unchanged ABI, not layout shrinkage.
- reflectionMixFactor is computed before rejected reflection guards. Active
  math can remain identical if it is moved after rejection; inactive field
  ownership must be established first.
- Compose retains primary-hit/camera-ray work despite rewritten branches needing
  mainly default hit.t. Prepare already stores atmosphereDist; substitution
  requires the same immutable tile/uniform snapshot and exact flow evidence.

Canonical shader math comes from ray-shading.js via ray-pass-manifest.js;
do not substitute split-file approximations. Browser staged transport is not
native monolithic runtime parity. No identical duplicate trace query established.

## Contracts And Next Gates

Manifest inspected directly: Hit96B, base192B, leaf176B, parent816B, pixel1024B;
pixel base offset16/parent208. No ABI change currently proposed.
Rank candidates only after measured stages. Producer changes require actual
poison/reused-tile positive AND independently executed omission negatives,
active/water images, console/GPU errors and matched full-frame timings.
Do not reduce samples, geometry, atmospheric physics or reflection depth to
claim a lossless optimization. No runtime fix or speedup in this audit.

Cursor's last selected review timed out empty; the selected orchestration tool
does not contain the newer primary stream-observability module. No paid retry
or successful Cursor claim here. One independent authorized Codex review ran.
