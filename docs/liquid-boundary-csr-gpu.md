# Indexed boundary-energy GPU contract

Latest RHI ownership, actual Vulkan readback, nine-anchor row-counter revision
and matched GPU timing live in `docs/liquid-boundary-force-rhi.md`. The original
eight-anchor/hash evidence below is historical, not the newest shader identity.

Numerical milestone2026-10-04; NOT production wetting/puddle, gameplay FPS,
native Vulkan acceptance or complete water delivery. Public release remains
7e01516. Read liquid-floor-boundary.md for floor geometry and CPU CSR.

## Implementation

engine/water/boundary-energy-gpu-csr.mjs freezes active positions into owned
f32 before neighborhood construction, retaining F then B. Combined65536,
default8m edges/max16m, int32 cell index and candidate budgets fail whole.
Physical64B scalar packing is reused; control becomes F,B,maxEdges,0.
Admission radius is f32(3*s)*(1+16*2^-23), distinct from physical support.
This includes a concrete rounding witness: (.0030718401540070772,
.0035519301891326904,.023536091670393944), s=.008, exact radius above h
but modeled shader q=.9999999403953552. Finite tests/conditional normal-f32
reasoning do not prove all compiler/backend arithmetic. Derived operations
match WGSL ordering; Mendel caught PI*(h2*h2), corrected to (PI*h2)*h2.
Unsupported derived/FTZ ranges are rejected. Separation underflow/force
overflow may still reach shader rejection; valid staging is not force success.
Arrays are owned but mutable: freeze their use until dispatch/readback ends.
CPU neighbor construction is NOT a realtime GPU spatial index.

engine/water/boundary-energy-csr-source.mjs::assembleBoundaryEnergyCsr derives
indexed WGSL from shaders/compute/liquid-surface-energy-boundary.wgsl.
Eight counted anchors replace ABI, limits, loop traversal and acceptance only;
numerical density/force statements remain in their single original source.
Missing/duplicate anchors fail assembly. Bindings7/8 are readonly u32 offsets
and neighbor ids; nine bindings total/eight storage buffers. Four separate
clear/density/force/publish passes remain required. Counters are failure,
completed density rows, actual CSR edges, completed force rows. Row bounds,
sorted unique ids and self are checked; success keeps inactive output tail,
any rejection restores the entire frozen output. Shader does NOT certify
reverse edges or spatial completeness: host frozen CSR owns those invariants.

## Evidence

Run node --test tests/water-boundary-energy-gpu-csr.test.mjs
tests/water-boundary-energy-csr-source.test.mjs for admission/assembly checks.
Serve repository sources locally and reuse the application tab at
tests/liquid-boundary-energy-gpu.html?csr. Add &captured for the pinned local
snapshot fe5a1561dd01ff241d86305bf8ee454c4258d1e42126db37c9345d798edde629.bin;
it is an ignored diagnostic artifact, not a mandatory shipped game asset.

Actual Nvidia Ampere WebGPU:33 cases pass, errors[] and console warn/error[].
Original26 cases retained;700 dense particles have490000 edges, force error
7.451e-9N. Five malformed CSR cases restore all frozen values. Captured frame159
contains483F+51321B=51804,4395010 padded-f32 directed edges; max component force
error1.5571e-9N versus independent f64 oracle on SAME frozen f32 positions.
Oracle uses physical3*s, not padded admission radius; tolerances include f32
arithmetic. Counts differ from prior f64 graph4404774 because coordinates and
physical support are rounded before GPU admission. No truncated rows asserted.
Net force/torque and tails validated, not only nonblack output or status.
Artifact .air-agents/liquid-boundary-csr-gpu-20261004.json records all results,
snapshot identity and shader543e6066d31e96e6fca8ee99f9508dceb857580f5a2a948cc8fbe4a08c486add.
The traversal-only refactor generates the same shader bytes as the first
accepted implementation. Full main-worktree1474tests pass40.236s.

Cursor eedfa5d9 timed_out240.705s, two allowed files/no violations integrated
and reviewed without paid retry; source duplication removed by coordinator.
Mendel bounded numerical review closed after ordering correction/witness test.
No live worker. No native indexed probe, GPU spatial builder, realtime timing,
solver coupling/pressure/CCD, moving-glass rigid reaction or visible pour
acceptance yet. These are the next gates, not another unchanged deployment.
