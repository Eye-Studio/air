# Relief Aligned Vector Read: Startup Gate Failed

OFF candidate, no ordinary renderer/native/browser activation or deployment.

`shaders/webgpu/relief-vector-read-candidate.mjs` retains canonical binding18
array<f32> and every original scalar site. An additional readonly group3/binding0
array<vec4f> must alias the identical immutable physical buffer, explicit offset
and size. Admission requires16B-aligned offset/size and at least16bytes. Only
globalReliefPointVector changes: aligned four-in-bounds words may use the vector
alias; all other cases retain the exact original four scalar expressions.
The subtraction guard follows offset<scalarCount, preventing unsigned underflow.
No precision/field geometry/sample count/header/OOB fallback changes.

This is distinct from rejected frame uniform/header/parent fusion ideas, but
adds a fourth group and raises current storage-buffer demand8->9. It is NOT
the portable-eight-buffer solution. No host integration or alias dispatch was
implemented; validation helper alone does not prove actual bound resources.

## Source And Actual Compilation

Three source/alias/Naga tests and runner argument test PASS. Source restoration
proves only PointVector plus alias declaration/layout change. Full current
Specular Solar passes Naga; no GPU output equivalence test was run.

Explicit --vector-read is only supported by the isolated compile diagnostic;
normal arguments retain canonical source. Base SHAf3b7f6fa...; selected SHA
6ea30a4b4e075cda4867d1345bfaa74bbc508d24c9e6fcf8f5dd1fc26db18a2b.

Owned Dawn child8984 did NOT finish pipeline creation within120s. The owner
killed only that child, terminal SIGKILL/120.155s/deadlineExpired=true; wrapper
exit1. No result event, device error or success is inferred from process launch.
No retry, higher deadline, post-control or runtime matrix is justified.

The retained dump is complete enough for the strict existing extractor:
HLSL119800B/3834lines, SHA
bfa1dbff91e2ea3aa769b4fd6c4552c43f7c80211fd039d91da74143a40f0468.
It DOES contain the intended aligned Load4 and unchanged four-Load fallback.
Disassembly184494lines versus canonical144811. That size is structural, NOT
GPU instruction count or proof of cause. Complete DXIL dump establishes that
DXC emitted output, not where all120s were spent; no pipeline completion timing
or standalone compiler attribution exists for this candidate.

Result: FAILED startup qualification; keep OFF. It has not demonstrated a
speedup and does not solve reported whole-game FPS. Avoid another same-family
guard/loop spelling sweep. All owned processes and independent reviewer terminal;
no user tabs/server/dist/security touched.

Raw receipt/provenance/HLSL/DXIL dump:
docs/evidence/relief-vector-read-compile-20261112.zip SHA
e5109d7bcdec67e2a38300dd288b43d0236594e37ba938d7476cbd681799ad93.
