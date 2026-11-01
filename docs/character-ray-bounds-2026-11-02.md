# Character Ray Bounds: Closed As Earth Performance Fix

## Active-Path Finding

DO NOT PROMOTE this research branch's renderer/packet changes. Browser app.js
initializes characterInRayScene=false and never sets it true. Its render packet
reaches uniform slot83; ray-header.js reads cameraUp.w; ray-scene.js gates
traceCharacter with it. Current browser uses raster character composition.
Authentic03116 Earth496B uniforms confirm slot83=0 while slot88=2048. Original
receipt/SHA and bytes are retained under input: an old actual frame plus current
source, NOT a new public capture. Speeding this unused scan cannot fix active
Earth. Rejected BEFORE any new scene build/compiler or public/default change.
Main/public remain9f0846b3/edc4e078.

## Retained Research

Borrowed full shadow root was rejected: independent Kant tests expose transform
addition-order cancellation, stale pose/rebase and mutable caller topology;
GPU-refit versus CPU subset enclosure remains unproved. Seven host tests retain
these counterexamples, not universal enclosure acceptance.

Replacement computes bounds AFTER the exact private subset f32 copy. Only
padding word15 of first8triangle records changes: low3/high3/tag/count. Layout
defined once in ray-character.js and consumed by RHI/WGSL. Invalid/legacy packets
retain original scan. No triangle xyz/UV/material or buffer binding/size changes.
Native writer does not emit metadata; legacy fallback is NOT native optimization
or parity acceptance.25focused host tests PASS, including private setScene copy,
unchanged xyz/UV, marker invalidation and mutable pose. Pass assembly PASS is not
full shader compilation. Two numeric probe modules actually NagaPASS.

Actual VulkanRTX3060Ti/617.42, authored bind geometry normalized to1.76m and
EXACT2048triangle production ray-LOD subset:3663controlled rays, geometry t/u/v/
triangle ID all exact;258hits/3405misses,3225rejections/438admissions. Omitted
control completes but fails815comparedwords. Separate uninstrumented AB/BA16pairs,
fourwarmup/eightdispatch batches: .475998ms baseline versus.491326ms candidate
(3.22% slower). Small controlled kernel, NOT full frame, materials, animation,
actual scene rays or FPS. Do not infer speed from88%rejections. No scene build,
image comparison or native game run for this closed candidate.

## Reproduction And Next

tools/character-ray-bounds-fixture.mjs accepts generate/run/verify with optional
-control/-cost suffix, then mesh-dir, output-dir, executable/report. Tracked
input includes position.bin/indices.bin/uv.bin; generated reference pins hashes.
Shared executor blob660b6068 matches reviewed prior research, with UUID/input/
executable/report binding. Evidence docs/evidence/character-ray-bounds-2026-11-02:

- positive/run-90f5f3eb-f478-4f88-ade9-43296e67e2fb.json
- control/run-0d7a652a-3e72-4d7b-af22-c8738b24c0e6.json
- cost/run-e00c1856-b5c4-4f85-b813-2be9c32e4b83.json

Materially different next action: exclude unused ray-character capability from
compiled browser scene source, retaining full real BVH shadows and raster/SSR.
The uniform-zero branch still retains traceCharacter for shader compilation.
Require capability/explicit opt-in/native export checks and real startup/frame
measurements; reduced source text alone is not compiler/performance acceptance.
