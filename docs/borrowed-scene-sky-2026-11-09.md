# Borrowed scene-space atmosphere producer

## Implementation

`rhi/webgpu-frame-sky-field.mjs` now accepts optional `sceneLayout` and a
matching `stage({sceneGroup,...})`. This mode borrows actual current-frame G0
without changing its camera reference, height, terrain or relief coordinates.
Only the bake origin is packed as F64 anchor minus current render origin,
then converted once to F32. Each slot owns only its64B configuration,80B domain
and32KiB texture; no private scene uniform, terrain buffer or scene bind group.
Caller retains the borrowed scene data unchanged through the ticket fence.
Missing groups reject before allocation. The bounded slot/fence/discard/loss
rules are unchanged. Default private spherical behavior stays unchanged.

Global-relief source is admitted to this producer API only with an explicit
borrowed layout. This is not a spatial error qualification or production
activation: the ordinary browser sky-indirect policy still rejects relief/cloud
capabilities, and no game scene authors sky-field inputs.

## Dependencies

Independent shader review and `tests/scene-sky-dependencies.test.mjs` establish:
current point diffuse sky depends on sphere shells, atmosphere density and real
view/Sun body visibility, including resident terrain16 and optional relief18.
The relief path uses distance tracing, not its four-sample normal reconstruction.
Density is reference-sphere altitude, not terrain-relative altitude. Camera
reference remains relevant despite the explicit point origin.

Current cloud source capability changes only pruned blank lines in this closure;
there are no cloud optical-depth reads. That proves current dependency absence,
NOT physically complete cloud lighting. Do not remove unrelated cloud visibility
or accept the broader cloud requirement merely from this source test.

## Actual Evidence And Failure

`tools/scene-sky-bake-gpu.mjs` uses a retained20,635,844-byte real relief buffer
and its matching496-byte historical scene uniform, explicitly padded with16
trailing zero ABI bytes. Resident terrain is explicitly absent, not substituted
from another capture. Exact and table-node probes use the same current camera,
F32 origin and shared direction helper; no copied atmospheric formula.

The full-relief run (owned child32780) wrote2048 paired RGB results, no GPU
errors, and reported1/1slot retired. Maximum component relative error is
0.0000150502; relative L1 is0.00000017166. However, the process exceeded its120s
wall cap and was stopped: numerical data exists but PROCESS ACCEPTANCE FAILED.
Files were written from04:34:37 through04:36:28 local time. No separate phase
timings were retained; do not attribute the whole duration to compilation,
dispatch or shutdown. A report file alone does not prove successful exit.

The distinct spherical-source control (child32936) exited0 in10.468s with the
same node-error metrics, no GPU errors and1/1retirement. These controls sample
one origin/Sun; they do not qualify a spatial room, terrain occlusion transitions,
clouds, native parity, startup targets, full-frame cost or game FPS.

Raw sources/packets/readbacks and separate process receipts live in
`docs/evidence/borrowed-sky-{relief,control}-20261109/`. Tests authenticate raw
hashes, original compressed inputs, numeric statistics and separate acceptance.
The first two preflight runs failed before GPU work on historical uniform size
and a reserved helper name; explicit padding/shared renamed direction source
fixed those checks, without loosening their assertions.

Validation: complete Node suite5539PASS/38skip/0fail121.816s; subsequent20focused
tests cover the added archives. Six actual retained WGSL modules pass Naga.
No Cargo generation, current frontend build, ordinary browser or native GPU
acceptance is claimed. No production deployment; public remains38d29799d.

## Next Action

Do not repeat the unchanged full-relief monolithic probe or enable it in game.
Preserve the borrowed-scene API but split body visibility from atmospheric
integration using the existing body-query/sky-query infrastructure. Extend it
to point-origin queries, capture stage timings, and qualify real local terrain,
moving views and producer-inclusive cost before scene/native activation.
The full project goal remains active, including clouds and all earlier gates.
