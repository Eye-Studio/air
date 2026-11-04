# CPU Normal Demand And GPU Admission Gate

Successor to `4e7d9b3f3`; candidate branch
`codex/fine-parent-domain-trace-20261104`. Original game/platform/performance
goal remains active. This is not a default/public/native-parity release.

## Actual CPU Dependency

`engine/character/index.js::update` still requires ALL current positions for
the exact grounded minimum, raster bounds, CPU fallback BVH, refit arithmetic
preflight and previous-presented history. Replacing that minimum with bone
capsules/approximations would change foot placement; not done. Full CPU position
bake therefore remains. Ordinary `getHeadlampPosition` only needs the normal
at one fixed rest-selected vertex; full raster normals come from the GPU owner.

`engine/character/skinning.mjs::skinVertices` now accepts final
`{normalVertex:null|index}`: null/default computes all normals; an index computes
only that normal while retaining exact position arithmetic, f32 stores, bounds
and weight/matrix ordering. Other normal words are deliberately untouched.
`update(dt,state,{cpuNormals:'all'|'headlamp'})` maps the demand to this option.
Browser requests headlamp-only ONLY when the actual prepared RHI reports
`characterGpuSkinning`; fallback/default requests all before the next bake.
This is render demand, not a change to the physics solver or character contacts.
Never use sparse CPU normals as an ordinary CPU raster stream.

Tests cover three sparse indices, exactly three bind-normal reads, untouched
NaN sentinel words, fallback restoration, invalid indices, all position words
and bounds, and real idle/run/jump at four phases each. The production fixed
headlamp selection is used in the authored test. Default all-normal results
still match the independently frozen scalar oracle.

## Cost Evidence

`node tools/bench-character-cpu-normal-demand.mjs` uses the actual authored
65,691-vertex idle model, pinned original helper from Git4e7d9b3f3, 12 warmups
and 18 rotating/reversing three-way batches of eight iterations. All position
words/bounds, default normal words and selected normal match before timing.
The benchmark's selected vertex is highest at the sampled idle pose, not a
claim that it is the production rest-selected headlamp vertex.

CPU helper medians: baseline2.743875ms, current-all2.479206ms,
current-headlamp1.885650ms (-31.28% vs baseline). Raw 54 batch samples and the
pinned baseline hash are in
`docs/evidence/character-cpu-normal-demand-bench-20261104.json`.
This is a Node CPU-helper result, NOT browser/whole-frame/FPS speedup or
public/default acceptance. It does not resolve Earth secondary-ray GPU cost.

## Actual GPU Safety Gate

One bounded Codex worker implemented only the fixture/stager, then closed.
Coordinator reviewed the actual admission contract and added poisoned candidate
colors and exclusive staging tests. No paid Cursor retry or extra browser/server.

Actual NVIDIA Ampere browser run uses production pose owner, checked shader and
`createWaterFrameAdmissionPass({bufferStatus:true})`; no recreated WGSL. Four
1x1 RGBA16F frames: valid accepted; finite f32 position-overflow rejected;
finite f32 normal-overflow rejected; valid recovery accepted. Rejected candidate
color is NaN. Actual status=1 preserves previous display [8,16,32,1] and
accumulated history [.25,.5,.75,.25]; accepted color/history [1,2,4,.5].
Static UV tail and unchanged unrelated position/normal channel are checked.
Same source buffers reused; submit/fence precedes mapping; all errors empty,
all maps/buffers/textures/owners/device retired. Full numerical projection:
`docs/evidence/character-skin-owner-gpu-20261104.json`.

Reproduce using `tools/stage-character-skin-owner-qa.mjs <NEW absolute
hostDist/tests/character-skin-owner-qa-name> <existing absolute hostDist>`;
open its page and click Run GPU Fixture Once. Bundle SHA
`5c8652d86b24d42b552dcad8b7ef7cde977709f1cd0b864e5857c3344ee1c2de`.
This proves direct owner/admission behavior, not live-scene injected failure,
asynchronous RHI fallback, native execution, temporal image quality or FPS.

## Integration Checks

Final full Node suite3076total/3034pass/42skip/zero failures,51216.3686ms.
Web build100.1s; private app5207bf0e36/character4fbd40f7bb/stylesbe87a848e6
under existing HTTPS host tests/character-cpu-normal-demand-20261104-v1.
Ordinary host entrypoint/manifest/data were not replaced. Exact candidate hashes:

```text
app 5207bf0e36f62d6dbf6037a17253f48e592eb2a9d2e96d1647d6c5bf1b21d40e
character 4fbd40f7bb4704a69c6f0f26c42576c095a8c6138b812c83a5a04fb61c90c9a9
styles be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917
```

Existing Chrome tab ran opt-in lab mono with actor image, skin/refit passes and
zero CPU raster-pose uploads, no errors. Diagnostic CPU switch restored CPU
uploads and actor image without GPU skin, then GPU mode was reenabled. Costs
remain unqualified: RAF~1008ms; no sequential profiler number is a speedup claim.
Offline native check and assembly pass; neither is native GPU parity evidence.
Native check9.02s/52 existing warnings. Final GPU reentry showed 120 measured
skin passes with CPU upload median/p95 zero and no errors; menu exit then passed.
No live scene GPU owner was left running. Images were inspected live, not saved
as durable image fixtures.

## Next Scope

Keep the shared GPU-pose path default OFF until qualified whole-frame paired
cost and temporal/multiview acceptance. Do not repeat standalone authored GPU
skin or this successful four-frame safety gate unchanged. Further CPU-bake
removal needs a separately exact contact/bounds/history authority, not sparse
proxies. Return primary optimization attention to the much larger planetary
secondary-ray GPU workload and inspect the closed-method ledger before a trial.
