# F32 Interval Core GPU Corpus

Status: actual finite arithmetic corpus passed, not universal compiler accuracy,
whole-field enclosure, continuous visibility, FPS or production activation.
No core shader source or renderer behavior changed.

Independent Codex review identified this missing evidence gate before more
geographic composition: AHE1 covers bound raw grid extrema, not rounded ray
coordinates or the entire canonical field. Existing core had CPU reasoning
tests but no standalone GPU receipt.

## Method And Result

`tools/f32-interval-core-gpu.mjs` builds680 cases and executes existing
`shaders/webgpu/f32-interval-core.mjs` Point/Add/Sub/Mul/Div/Sqrt/Dot3 on D3D12.
Inputs upload raw bits, including signed zero, subnormal values, NaN and
infinity. Cases include cancellation, normal boundaries, invalid denominator
domains, interval order, overflow and128 deterministic randomized cohorts.
Each valid GPU interval must contain its actual shader result and independently
computed F32 endpoint results; Dot3 also checks three sum groupings. Invalid
cases must remain invalid with reversed endpoints. This is a finite corpus,
not coverage of every rounded input, allowed backend approximation or FMA form.

Owned child30400 exited0/793.925ms, deadline90s not expired, errors0.
671 valid /9 invalid cases passed. Whole-process elapsed is not pipeline wall
time, cold-cache compilation, steady frame cost or a speedup. Three owned GPU
buffers are destroyed and mapped readback unmapped even on assertion failure.
Runtime wrapper retains the Dawn native instance through the callback.

## Evidence

`docs/evidence/f32-interval-core-gpu-20261116.zip`,22,969bytes,
SHA256 `2a04b0e78b6090802ed56283608135a9d420738f2e29c7580e56bfdd645062a7`.
Contains actual raw inputs/outputs, executed WGSL, owner/report/logs, tool/core
source and content manifest. Replay tests reconstruct every input bit, compare
source, verify child/errors/raw outputs and reject narrowed intervals, promoted
invalid results and truncation. The executed WGSL additionally validates in Naga.

## Next Gate

Keep default rendering unchanged. Compose rounded radial altitude, geographic
coordinates and height/weight bounds for the SAME canonical graph. Unsupported
domains stay unknown; only full positive segment coverage may authorize a skip.
Do not substitute raw texel maxima, point samples or this standalone arithmetic
receipt for full surface enclosure. Ordinary scene FPS/startup remain unresolved.
