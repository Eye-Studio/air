# Local Emitter Stage Split Candidate

## Scope Before Measurement

Isolated selectedc458 checkout `.air-agents/local-emitter-split-20261111`.
Worker owns only the pure lighting-stage builder and candidate-specific tests;
coordinator owns compile harness, integration and acceptance. Mobile355e83811
remains on research branch; selected checkout is not mobile parity evidence.

The source split targets ambient/emission, headlamp and line emitters in their
existing addition order. Same F32 continuation scratch; no new fields/bindings,
shadow sample reduction, light removal or solar/Beer ordering change. Default
callers remain unchanged. New shaders must prune the other emitter closure;
three filenames containing both closures would not solve compiler complexity.

## Frozen Compile Probe

`tools/lighting-leaf-compile-gpu.mjs` loads actual candidate generator, reproduces
the prior specularLighting SHA8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42,
then compiles canonical and three split modules serially on one actual D3D12
hardware device with the production scene/target/transport layout descriptors.
It does not increase device storage-buffer limits. Unrelated graph files and
scratch layouts must remain exact. One child,600second deadline, no retries or
browser mutation. Record every source/module diagnostic/API wall interval and
the SUM of all three new compilation times, not only the fastest stage.

This is a compile probe, not shader execution or startup acceptance. Order,
driver cache and contention remain confounders; do not call it a cold-cache
experiment or infer full-game FPS. A weak/fast canonical baseline does not prove
a cold-start gain. Pipeline creation success is not a rendering fix. If promising,
next execute same frozen continuation inputs including positive headlamp/line
shadows, emission, misses, unshaded and wet paths before full-RHI cost admission.

No pipeline compilation has been run for this candidate at this checkpoint.
