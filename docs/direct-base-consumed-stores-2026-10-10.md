# Consumed Direct Base Stores

Private candidate atop41c57094, NOT a published or performance-accepted fix.
Measured ordinary direct prepare1.57ms motivated this change; smaller writes
alone cannot prove speed because compiler vectorization/cache behavior matters.

## Method And Ownership

shaders/webgpu/ray-direct-transport-builder.js keeps directStagePrepare and all
ray/shading/geometry arithmetic unchanged. Water writes the complete160-byte
base and656-byte parent. Nonwater writes four mode flags, camPos, preparedColor,
primaryHit.t and primaryHit.isWater only:12 semantic f32 words,48 bytes.
Unused base.rd and other primaryHit fields remain unowned. Ordinary still writes
complete leaf0 and rayCount (select evaluates its unused conversion operand).
The816-byte ABI, tile order, helper code, samples and effect defaults do not change.

Lighting reads only base mode flags before parent fields. Nonwater compose reads
preparedColor, modeWater/modeOrdinary, leaf0.color, camPos and primaryHit passed
to attenuatePrimaryWater; that helper reads only t/isWater. Full-base water
compose/diagnostics still own all fields. Whole Hit value copies can carry poison
in unused fields, but no unused field is converted, tested or used arithmetically.

## Actual GPU Contract Evidence

tools/direct-base-store-fixture.mjs loads the selected root and transplants its
actual producer stores, lighting/compose entrypoints and primary Beer helper.
Finite prepare/light/water-compose stubs separate ownership from physical optics.
All semantic fields are independently walked from the real layouts; alternating
finite and NaN poison, four cases with six sky/ordinary/ring/water reuse phases,
all owned fields compared bitwise and inactive fields retained. Actual consumer
output compared against a full-record reference within each phase. ABI padding
is not claimed as owned. Partial fields cannot silently retain previous water.

Actual Vulkan NVIDIA RTX3060Ti, driver617.14; five pipelines READY, positive
4cases/24reuse phases PASS. Three separately generated controls omit nonwater
primaryHit.t, modeWater or camPos; all compile and each fails the zero-failure
oracle as expected. Focused GPU-enabled test5PASS, no skipped controls.
Probe SHA256 F13EE0437EE558951EF7264F6F334715F4E3B87EA070CEAB46218EAC6444F955.
Producer SHA256 C1033A786CE12FF7AD06BDF71C3BD24E405854473A82A3D946747D59FEDCA325.
The initial generation chose obsolete v1 protocol and was rejected BEFORE GPU
execution. Corrected v2 uses input352/record816 bytes; tests pin these values.
Do not count that rejected execution as shader or pipeline evidence.

Reproduce: set AIR_DIRECT_BASE_GPU_PROBE to the existing probe executable and
run node --test tests/direct-base-store-fixture.test.mjs. General suite996PASS,
two explicit GPU skips; assembly11PASS/build c7919f5e94/character644b5c442d.
Shared loader refactor keeps glass fixture behavior and source hashes intact.

## Open Acceptance

The live tab intentionally still holds baseline e5a9b288c2, fully compiled.
Candidate c791 build is NOT loaded or accepted as a visual/FPS improvement.
Next fixed seeded camera/date/pose/waves HDR/image and prepare/full grouped GPU
comparison, plus water-active/underwater and ordinary modes. Reject the candidate
if it provides no benefit or changes required images; do not weaken quality.
Cursor review2bb9d4ef timed out after120s, empty stdout, no accepted review;
no paid retry. Codex Jason completed read-only review on matching C103 source,
no actionable findings in producer/new fixture/test; no edits/builds/rerun.
Review confirmed nonwater owned reads and whole-Hit copy safety in this scope.
Actual water diagnostics/optics remain outside stubbed fixture acceptance.
Native assembly uses unstaged direct WGSL; do not infer native performance gain
from this browser-only staged-store change, despite common shader assembly.
M4/native game/all-scene acceptance and cold startup remain open. No public deploy.
