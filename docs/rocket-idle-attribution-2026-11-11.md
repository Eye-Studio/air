# Idle Rocket Attribution

## CPU Simulation

Russell supplied tools/rocket-idle-cpu-profile.mjs and its bounded tests.
Actual mission/WASM/Jolt owners use the9040-triangle source,5382-point contact
cloud,60 warmup +60 measured frames in paused and running-zero-throttle cases:
240total frames,120measured Flight/Jolt steps, paused case0steps.

Durable cpu-raw.json records0.1224ms median/0.3128ms p95 session tick when
running; contacts0.0356/0.0659ms and Jolt0.0214/0.0314ms (inclusive boundaries,
not additive). Paused tick0.0049/0.0094ms. Fuel stays200000kg; support error
under1cm and residual speed under0.1m/s. Raw samples independently recompute
the recorded summaries. Component/input hashes are retained; text provenance
accepts Git LF/CRLF conversion only, binary input hashes remain exact.

The earlier cpu.json and worker figures are separate runs, not requalification
of one timing result. These headless measurements exclude DOM, rigid capture,
GPU, browser scheduling and native runtime. They do not prove the cause of the
user's approximately333ms browser frame, but do not show a simulation-sized
stall on this host. No production physics was changed to improve the numbers.

## Partial GPU Core

New tools/helpers/rocket-pad-profile-fixture.mjs uses the actual surface factory,
ROCKET_SITE camera/target and authored mission FOV. Finite-light source capability
is enabled like Rocket, but idle packed light count is zero. No rocket rigid
mesh, plume, atlas, late output/optics, UI or presentation is included.

Selected clean7fe568d17a4661dd1d1fd3847addded72014bb0a (runtime9d98a68ad),
real v3 point data,512x320. Child3400/session14239 terminates1 after185.562s:
generic reflection-omission witness fails difference>100. GPU validation errors
are empty. Overall capture is NOT accepted, and its relief-only cohort never ran.
Do not loosen this control to claim successful scene rendering.

Before failure,128actual resident timestamp records completed (64per mode,
16warmups excluded). Independent raw decode gives5.865472ms median,
6.422528ms P90 grouped core. Profiled medians: Primary3.2768, Direct0.851968,
Expand0.131072, Solar0.098304, atmosphere1.114112ms. These are partial timestamps,
NOT accepted game FPS, a paired speedup, or proof that detailed terrain is cheap
in the real frame. Other phases remain unmeasured.

The old failed harness did not retain exact omission difference or final compile
timings. It now saves compiler progress and the off-image/difference BEFORE the
assertion. No unchanged GPU retry was performed. Original pad helper source
was not captured in this failed run; actual frame/data/WGSL are retained. Future
pad captures snapshot helper/spec inputs too. A subsequent FOV refactor consumes
the same mission spec rather than duplicating its70-degree constant.

## Evidence And Next Gate

docs/evidence/rocket-idle-attribution-20261111/partial.json.gz retains actual
scene packets, frame, WGSL, metadata and128raw timestamps. Large images/scratch
are omitted with hash inventories, so it cannot independently qualify images.
12258047bytes, SHA256
1e13f96a21d8d88c0c824723f053f97161412421b6d29cd5c8222f2c6ce12e77.
tools/rocket-pad-partial-evidence.mjs preserves failed-owner status, checks the
real v3 packet, source provenance, and recalculates partial timestamps; negative
tests reject rehashed ticks or a fabricated successful owner. Six focused tests
pass/0skip/0fail in0.755s. No application source/build/deploy change this turn.

Next actual whole-frame attribution must include rigid/late atmosphere, camera
optics/reconstruction/post and CPU world/residency work. Do not repeat this
unchanged core to fix its unrelated positive-witness threshold. User was asked
asynchronously whether3FPS persists after9d98a68ad; no answer yet. Existing tabs
were untouched. All owned jobs/workers are terminal; reported RocketFPS and the
full project goal remain OPEN.
