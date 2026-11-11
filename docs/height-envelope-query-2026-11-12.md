# GPU Height-Envelope Queries

## Method And Invariants

OFF component for the next conservative terrain traversal; not an application
integration or a Rocket FPS fix. Existing CPU models, canonical relief packet,
runtime WGSL and mobile355e83811 remain unchanged.

`engine/world/height-envelope-gpu-packet.mjs` builds a detached AHE1 u32-word
sidecar directly from finite F32 grid data, once per immutable grid generation.
Header16words: magic/version/width/height,periodicX/levelCount/directory/nodes,
globalMinBits/globalMaxBits/totalWords/reserved. Four-word level records contain
relative word offset,width,height,base-texel span. Original leaves use one word;
internal nodes use two words for min/max. Ceil-halving retains odd edge children.
Payload is approximately6.67B/texel, not duplicate two-word base min/max arrays.
Normal extrema are original F32 values. Subnormal internal/global extrema widen
outward to normal-or-zero endpoints, so FTZ cannot turn a lower bound upward.

`shaders/webgpu/height-envelope-query.mjs` supplies one shared WGSL rectangle
query. Half-open integer TEXEL rectangles must already include all bilinear
neighbors. Nonperiodic X and all Y extend edge texels, including wholly exterior
requests. Periodic X normalizes signed modulo and splits a seam at most once;
spans at least the grid width cover all X. Parent polar policy remains separate.
Iterative64-entry DFS compares integer footprints, rejects disjoint nodes and
consumes fully covered nodes. Depth<=13 needs at most40pending nodes. Signed
input range[-2^29,2^29] avoids subtract/modulo overflow. Query visits cap at
min(requested,4096). Exhaustion/stack failure discards partial extrema and returns
the complete GLOBAL bounds with completion=0, NEVER empty terrain. Invalid
rectangle/budget0 also returns global bounds. Complete queries return flag1.
Subnormal leaf bits are detected as integers and explicitly widened before
floating comparisons. Signed-zero bit identity is not claimed.

The host-generated packet is a trusted input contract, not GPU-validated data.
Returned arrays are mutable snapshots: future owner MUST prohibit mutation after
publication, match canonical data/revision, check actual maxStorageBufferBindingSize
and maxBufferSize, and retain old generations until GPU completion.8192square
admission is an arithmetic limit and could allocate roughly447MB, NOT a minimum
WebGPU allocation guarantee. QA binding0:0 is not a chosen production binding.
Do not alias it over actual scene uniforms or append this sidecar silently to
the existing relief ABI. Malformed/stale packets cannot be treated as conservative.

## Actual Evidence

Actual Dawn D3D12 / RTX3060Ti owner20580 terminal0,801.988ms wall. Shader/pipeline
preparation109.213ms is a single API wall, not cold startup or frame cost.
Four owned buffers released; no compilation/validation/device errors.

1036queries over actual parent2160x1080,fine602x602,actor/camera513x513 plus
odd7x5,subnormal2x1 and singleton1x1 controls. The21,493,312B sidecar covers all
seven grids; host upload bytes are reconstructed/authenticated, NOT GPU readback
of the whole sidecar. Results:
- 559complete reductions,477conservative fallbacks;14invalid inputs included.
- 146subnormal-grid queries, all enclosed with explicit FTZ widening.
- Budget1:89complete/422fallback. Budget4096:470complete/41fallback.
- Invalid requests:14fallback,zero visits. Largest actual visit count4096.
- Normal complete outputs equal independent CPU extrema numerically; fallbacks
  equal global bounds AND enclose the independent requested-rectangle extrema.

41wide/edge-heavy queries exhausting4096 is an explicit performance/tightness
limit: quadtree rectangle traversal is NOT uniformly logarithmic. More budget
is not the next default. Evaluate coarse conservative covers or alternate
rectangle decomposition if they dominate actual traversal queries.

First20312 terminated1 before pipeline creation: WGSL reserved identifier `meta`.
Corrected names only, next20580 passed; failed source/diagnostics/report/logs
retained. No hanging compiler process, retry of unchanged source or browser action.

Archive `docs/evidence/height-envelope-query-20261112`,53342B,
SHA2566414e89dc4516679d3dd6d412c472311da0fb606658655838af901f3d0c731ed.
`tools/height-envelope-query-evidence.mjs` reconstructs hierarchy/input/shader
from retained actual field, authenticates upload hash and checks actual outputs.
Independent review identified a fallback-oracle gap; current offline checker
also verifies source-grid globals and requested-rectangle enclosure. It rejects
matching narrowed fallback metadata/output; no rerun or relabeling old GPU source.
25focused tests pass (packet/evidence plus existing height/composition/angle
archives). No old evidence-source pins or baseline expectations were changed.

```text
node --test tests/height-envelope-gpu-packet.test.mjs tests/height-envelope-query-evidence.test.mjs tests/height-envelope.test.mjs
node tools/height-envelope-query-gpu.mjs <dawn-index.js> <actual-field-capture> <new-output-directory>
```

## Next Acceptance

Port the reviewed F32 coordinate/bilinear/weight/composition/radial interval
operations to shared WGSL and connect this query behind an explicit sidecar RHI
contract. Require whole positive coverage for visibility, conservative fallback
on unsupported/budget/contact cases, and completed-query GPU tests with negative
terrain controls. Only then measure full-RHI atmosphere and ordinary Rocket FPS.
Raw extrema alone do not certify rounded interpolation or continuous visibility.
Production remains unchanged; original performance/startup/visual/platform goal
is active and incomplete. Do not deploy an inactive primitive as a performance fix.
