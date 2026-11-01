# Earth Character Refit Cost Gate

## Material Delta And Protocol

Existing full-mesh GPU refit already has Lab evidence. This new gate is Earth
with the published adaptive relief, parent Solar and canonical aerial path,
not another unchanged Lab/preflight/kernel benchmark. Source is clean built
8ccceae2, also the runtime source of844e8348 (later evidence/docs only).
No shader formula, topology, animation, precision or default change yet.

Same Chrome3/tab1570325110, private staged source, fixed planet-shadows QA,
reliefSourceCohorts=1/reliefPointPair=adaptive. CPU0/GPU1/CPU0 uses explicit
characterGpuRefit override. Manually prepared aerial must be ON in every arm;
do not compare a full atmosphere control to a field-enabled candidate.
Use the same FOV70/788x559 target/fixed scene and complete actual point payload
7cf7e0d0/11833716B. Retire each owner before navigating; no second GPU scene.

Each arm submits240 bounded frames and retains120 complete GPU timestamp
samples. This is not foreground/browser FPS. Admission is predeclared BEFORE
obtaining arm timings: GPU whole-frame median <= BOTH controls*1.02 and p95
<= BOTH controls*1.05; CPU whole-frame median <= BOTH controls*.90. No tolerance
or sample-window changes after seeing results. Include host input validation,
packing/upload and encode costs, not just the removed CPU-shadow-BVH label.

Actual GPU refit must execute, not silently fall back. Inspect whole actor and
real mesh-shadow outline/materials; no capsule/cylinder replacement. Existing
numeric full-mesh/refit/status controls remain separate from Earth image and
performance evidence. Preserve source/pose/data/setting attribution limits;
the v1-only HDR observer cannot certify rebased v3/v4 full-frame input identity.

If this gate fails, do not enable GPU/auto by default or repeat it unchanged.
Use the actual newly measured bottleneck for the next implementation. CPU
animation/skinning is not removed by GPU shadow refit. Automatic policy,
Earth animation/rebase recovery, other adapters/native/headset acceptance and
the full original goal remain OPEN.

## Actual Result: Default Admission Rejected

RTX3060Ti/617.42, actual240submissions/120complete GPU samples per arm,
same7cf7 packet/single-point source/aerial active/errors[]. No timestamp
truncation. GPU refit really executes:120samples/0.327680ms median, no CPU
shadow samples. CPU controls each have120CPU-shadow samples and no GPU refit.

| Arm | CPU Median ms | GPU Encoder Median ms | GPU p95 ms | Submission Interval Median ms |
| --- | ---: | ---: | ---: | ---: |
| CPU1 |23.100|37.158912|38.273024|67.850|
| GPU |11.700|38.600704|40.173568|54.750|
| CPU2 |26.200|37.289984|38.885786|70.950|

CPU ratios.50649/.44656 PASS. GPU median ratios1.03880/1.03515 FAIL the
predeclared1.02 guard. GPU p95 ratios1.04966/1.03312 pass1.05. No threshold
change or automatic/default activation. Existing explicit optional GPU mode
and exact CPU fallback stay unchanged. Do NOT repeat this gate unchanged.

Lower submission intervals are useful but NOT foreground FPS and do not waive
the encoder guard. GPU timestamps bracket the submitted encoder, not all
queue.writeBuffer transfer work (rhi/webgpu.js::createGpuFrameTimer,
webgpu-scene-buffers.js). The modes have different host packing/upload work;
do not sum CPU and GPU medians or claim complete queue/DMA cost from these
timestamps. Scene/pose/configuration requested fixed; GPU buffer-by-buffer
whole-input identity and rebased v3/v4 full-frame HDR are not certified.

Source audit found no duplicate preflight to remove: it was already fixed.
CPU skinning still runs in both modes. Full-frame GPU Specular remains about
17..18ms of37..39ms. Existing per-stage diagnostics already exist through
gpuStagePerf=specular in webgpu-glass-transport.js. Next one NEW current-source
leaf-attribution run may use that path; it is instrumented pass splitting,
NOT unmodified timing or a new pipeline optimization. Do not implement a
duplicate profiler/device cache; both already exist on current source.

## Completed Current-Source Stage Attribution

The existing gpuStagePerf=specular diagnostic completed240submissions and120
samples per label on the SAME8cc source/7cf7 packet/single-v3/aerialON/CPUrefit.
Raw current-specular-leaves-{burst,owner,retired}.json is retained alongside
the three-arm reports. No timestamp truncation or captured errors.

| Stage | Median ms |
| --- | ---: |
| Whole instrumented encoder |37.421056|
| SpecularPrepare |.655360|
| SpecularExpand |7.798784|
| SpecularLighting |.262144|
| SpecularSolarLighting |8.388608|
| SpecularCompose |.393216|
| AerialProduce |1.966080|
| AerialResolve |3.473408|

Instrumentation splits the existing transport stages; this is attribution,
NOT a speedup or uninstrumented/foreground FPS. Background low-clock samples
later became much slower: use the retained bounded burst, not a later overlay
as a controlled comparison. Retirement observed dispose897174.5/disposed
897288.1ms, current=null, publication disposed=true, errors[]. No live GPU
owner was left running. Next implementation targets shared geometric search;
do not rerun this completed profiler or the rejected default-refit gate.
