# Full-Mesh Character GPU Refit Candidate

## Measured Motivation
Local ordinary Lab99e447e603, sameIAB16/framePerf1/gpuPassPerf1, animation active:
first rolling120 CPUtotal10.10/packet5.00/BVH4.70ms. Saved later PNG/text
local-character-bvh-subset-20261010 shows total10.30/p9515.10, packet5.00/
p956.91, BVH4.70/p956.61ms. CORE-only GPU4.98/p955.37; no full-engine/M4/
improvement claim. Existing full shadow packet transfers12,134,368bytes/frame.
Public Lake front steady c0b3934 full groups GPU16.06/p9516.45 CPU9.80/p9510.40,
saved public-lake-front-steady-c0b3934-20261010.txt. Do not conflate viewpoints,
different scenes/adapters or CPU subsets with additional total cost.

## Topology Plan
engine/character/shadow-gpu-plan.mjs snapshots indices and tri-to-leaf ids,
then groups internal nodes by depth (deepest first). Metadata is3T indices,
T leaf ids, T-1 internal ids; levels use word offsets into metadata.
Validates exact packet layout/leaf partition/DFS child and escape intervals,
bounded131072triangles, safe u32 pose indexing. Integration replaced recursive
walk with iterative intervals and a32-depth limit; freezes scalar schedule
descriptors. Private WeakMap provenance in shadow-bvh.mjs binds the original
indices, vertex count and topology to the packet. Plan metadata/topology getters
return defensive copies of private validated data; consumers seed those copies,
never mutable packet topology. Private plan branding and dispatch admission
reject forged plans, changed indices/count, nonfinite pose/all16 model words,
u32 address wrap and insufficient output capacity. These helpers are not yet
enforced by production RHI. Nine plan/admission tests pass, including mutation
isolation, malformed topology, excessive depth/address overflow.

Cursor job character-gpu-refit-plan-20261010-v1-fc0b1263 completed130.666s/exit0,
two allowed files/no violations/4testsPASS. Coordinator reviewed and integrated,
added iterative/bound/schedule hardening and two tests; no paid automatic retry.
This successful executor run is independent of earlier failed camera reviews.
Independent Codex Halley review completed and closed: five ownership/admission
findings addressed by coordinator helpers/tests. Numeric f32 equivalence remains
open: CPU JS-double padding and GPU f32 padding are not bit-identical even for
identity transforms. Require conservative bounds of actual GPU triangles and
explicit raster-transform agreement rather than pretending bitwise CPU parity.

## Execution Fixtures
tools/character-refit-fixture.mjs emits the shared WGSL and independent CPU
reference JSON. Small fixture:129 triangles/387 vertices, partial workgroups,
rotation/translation, changed UVs, finite-input transform overflow and recovery.
Authored fixture:65691 vertices/94800 triangles/189599 nodes/17 reduction levels,
real FBX idle/running/jumping/idle plus rotated/translated running via shared
skinVertices, no mesh truncation.
Commands: node tools/character-refit-fixture.mjs .air-agents/refit-small.json;
repeat with .air-agents/refit-authored.json --authored. Host fixture test passes;
fixture creation is not GPU execution or performance acceptance.

## Actual Vulkan Execution
native/src/bin/character-refit-probe.rs uses wgpu24 with an explicit common
six-binding layout (five storage buffers), immutable per-depth uniforms and
separate reset/transform/leaves/reduction dispatches on reused buffers.
Actual RTX3060Ti/NVIDIA617.14 Vulkan: small4cases and authored5cases, each two
rounds and bases0/192,36 successful dispatch chains. All actual GPU leaf bounds
contain their emitted triangle vertices; all parent bounds contain children.
UV/pad words compare exact bits, including negative/tiled UVs and signed zero;
explicit negative-zero index witnesses survive JSON roundtrips. Protected topology
agrees; all remaining prefix/
suffix words retain poison. Finite-input transform overflow status1 leaves the
previous output unchanged; subsequent valid input recovers to status0. Topology
is seeded ONCE per base, not per frame; all cases/rounds update that same output.
Max CPU/GPU delta:1.4551915e-11 identity authored,3.0517578e-5 rotated/translated
authored. Comparison tolerance is a fixture policy, NOT a general proof for
arbitrary cancellation/large-world transforms or raster output agreement.

Reproduce:
```
cargo build --offline --manifest-path native/Cargo.toml --no-default-features --bin character-refit-probe
node tools/validate-character-refit.mjs native/target/debug/character-refit-probe.exe .air-agents/evidence/character-refit-execution
```
This feature-off standalone diagnostic is not default-Jolt/native game parity.
Runner requires a fresh archive directory (host refusal test preserves old bytes),
stores source/binary/fixture SHA256, actual output, exact exit status and five
EXECUTED negative controls: corrupted/clamped/sign-stripped UV, missing status
reset and missing reduction. Each fails its specific numerical/recovery gate,
not compilation. Latest report:
.air-agents/evidence/character-refit-execution-v2-20261010/report.json.
Independent Codex Poincare review completed/CLOSED; all three concrete test gaps
fixed (UV range, signed-zero serialization, evidence overwrite) and rerun on GPU.
Earlier v1 archive remains intact; it did not test seed-once lifecycle.
Cursor execution-probe job499df1c9 timed out241.266s with one allowed source file,
no scope violation and no final result; not an accepted worker success. Coordinator
salvaged/reviewed it, fixed Rust format/map lifetime/finite admission/whole-tail
poison checks and exact UV bit comparison, built and ran the GPU gates above.

## Shared Compute Contract
shaders/webgpu/character-shadow-refit.js exports a CANDIDATE source, NOT loaded
by index, character layer, scene buffers or RHI. Uniform96B: affine model64,
shape vec4u(vertices,triangles,nodes,output base floats), phase vec4u(level
metadata offset/count,reserved,reserved). Bindings uniform0, packed xyz+uv1,
transformed vec4f scratch2, metadata u32 storage3, shared character floats4,
atomic status5. Dispatch reset -> transform -> leaves -> each depth reduction.
No cross-workgroup spin; each dependent depth needs a separate dispatch and
explicit common bind-group layout, per-dispatch immutable uniform records.
Existing node escape/triangle fields must be seeded once and preserved.
Nonzero transform status prevents leaf/reduction writes; it DOES NOT by itself
reject the renderer frame. Integration must not shade a new pose with stale BVH.
Missing production admission/fencing is a mandatory gate, not optional fallback.

Naga/SPIR-V compile PASS2213words after reserved field layout renamed shape;
initial compiler rejection prevented any browser/published use. That compile
was not GPU execution. Subsequent isolated Vulkan execution is recorded
above; neither compile nor that fixture certifies game silhouette or FPS.
CPU JS-double-to-f32 transforms and GPU f32 matrix evaluation may differ;
require raster agreement and conservative bounds on real poses/large coordinates.
The finite/overflow/negative-control/partial-workgroup Vulkan gates above passed;
production frame admission still blocks runtime activation. No UV caching: mutable UVs
must be validated/uploaded, or use a genuinely owned immutable revision.

## Remaining Delivery Gates
Browser WebGPU execution and raster-transform agreement; descriptor lifetime and
old generation rejection in production RHI; integration
before every ray/shadow consumer without CPU readback; shared native adaptation;
visual shadows, all-eye transforms, frame history and measured CPU/GPU/M4.
Never replace full silhouettes with capsules or call these sources an FPS fix.
Current public remains c0b3934; GPU refit is not production-enabled/published.
