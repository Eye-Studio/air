# Character Packet Phase Timing

This records the8e33d41 diagnostic checkpoint. The newer opt-in GPU producer,
separate GPU-input clock and phase reset are documented in
docs/character-refit-release-port-2026-10-10.md; default CPU diagnostics remain.

## Method

env/browser/app.js brackets the existing buildShadowBvh and optional
buildRayMesh calls with performance.now only when framePerf is enabled.
The calls, arguments and returned geometry remain unchanged. No shared
transform, LOD omission, lower-detail silhouette or GPU refit is introduced.
env/browser/presenter.js records shadowBvhMs and rayMeshMs in independent
bounded rings exposed as cpuShadowBvh and cpuRayMesh. They are subsets of
CPU packet time, never additional terms in CPU total. Missing/invalid/negative
samples are ignored; real zero samples are retained. Labels appear only after
each respective ring has a sample. Default gameplay makes no new clock calls.

## Host Evidence

Codex Zeno4 independently added tests/character-packet-timing.test.mjs:
six VM tests cover summaries, independent rolling windows, minimum capacity,
invalid samples, no double counting and conditional panel output. Coordinator
ran these plus gpu-pass-timing tests:12 PASS; full suite920 PASS. Build PASS:
app.e42b89a04d.js/character.b438c2262a.js, correctly dirty b7 manifest.
This does not test app timestamp gating dynamically or measure saved work.

## Runtime Gate

Same existing IAB2/tab18, local4188, query
?qa=lake-surface&framePerf=1&gpuPassPerf=1; exact app.e42b89a04d.js/characterb438.
Full groups READY14:07:56.492Z/errors[], Jolt terrain active. Rolling120:
CPU total9.00/p959.91ms, packet4.30/p954.60, shadow BVH4.00/p954.21,
ray mesh0.10/p950.20. Full encoder GPU9.57/p959.90ms, present10.40/p9511.70.
Output1280x720, browser adapter identity not exposed; fixed surface QA is not
ordinary all-scenes or M4 acceptance. Both subsets carry120 valid samples.
Saved character-phase-e42-surface.png/txt and -errors.json in primary
.air-agents/evidence/cpu-refit-fused-20261010. Independent full-PNG slice
x480:1100/y200:620 compared with glass-stage-preload-candidate.png:
781200 RGB channels exact, zero changed. This is not whole-frame equality.
Public b7 normal full-group/front-above-lower character regression was accepted
before navigation; these diagnostics are not published. CPU BVH is the dominant
measured packet work; legacy LOD omission cannot recover the whole4.30ms.
Diagnostics alone are not a speedup or M4 proof. Next prioritize full-mesh refit
and GPU-resident pose/packet delivery with strict real-silhouette/ownership gates.

## Consumer Audit Limit

Cursor legacy-character-lod-consumer-gates-20261010-7cf9d37b timed out121.233s,
exit1, no final/no edits/no violations. No paid retry or accepted finding.
Skipping legacy ray mesh remains a hypothesis, not implemented behavior.
