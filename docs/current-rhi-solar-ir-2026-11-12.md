# Current Solar Intermediate IR: Equivalence Not Established

## Follow-Up: Entry Body Matched, Full Module Scope Still Limited

The raw text mismatch below includes preserved debug locations, source SSA/block
names and extra debug/type-annotation metadata. `compare-dxc-ir-body.mjs` now
compares the complete ordered entry body modulo only local SSA/block names and
debug locations. It resolves precise metadata to its exact !{i32 1} value and
rejects unknown semantic attachments; constants/types/opcodes/operand order,
branches and precision are retained. All130475normalized lines match exactly.
This supersedes the implication that differing dump sizes demonstrate a
different executable entry, NOT the restriction against claiming whole-module,
resource metadata, numerical execution or performance equivalence.

`attribute-dxc-ir.mjs` follows DILocation lexical scopes to original HLSL
subprograms. Of116314instruction-text rows,4518have no debug origin. Largest:
v_202(global relief index wrapping)11592, v_278(globalReliefPointVector)10824,
v_55(point-frame projection)8436, v_68(point coordinates)6210. Header v_94 is
3516, NOT the largest final contribution despite its large initial body.
These are debug-origin structural counts, not compiler CPU time or GPU frequency.

Five parser tests PASS, including SSA/decorated names, lexical scope/cycles,
instruction/constant/precision mutants and unknown semantic metadata rejection.
Retained complete comparison and all attribution rows:
docs/evidence/current-rhi-solar-ir-body-20261112.zip SHA
1d9a6f7c20349e50809fffaeb9d102697c8c82752d91a7355f74c17f10bc4f96.
No new compilation/GPU run for this follow-up; it reads retained bitcode only.

Official implementation context (not proof of packaged compiler revision):
[Microsoft extraction helper](https://raw.githubusercontent.com/microsoft/DirectXShaderCompiler/main/utils/hct/ExtractIRForPassTest.py)
uses fcgl/Odump with pause/resume for partial pass extraction;
[IDxcOptimizer implementation](https://raw.githubusercontent.com/microsoft/DirectXShaderCompiler/main/lib/HLSL/DxcOptimizer.cpp)
separates function prepasses and module passes. No partial-pass performance
conclusion or changed compiler settings follows from these sources.

Independent review identifies a distinct next candidate, NOT an implementation:
binding18 vector storage/direct aligned PointVector loads, retaining unaligned
height-row fallback and all field math. Actual bound range must be16B-aligned,
not merely allocation capacity. Signed indices, u32 wrap and scalar/vector OOB
robustness are unresolved contracts; never replace them with assumed zeros or
claim universal equivalence. Inspect generated load consolidation before timing.
No prior matching candidate found in inspected records, not proof of novelty
across every historical artifact. Worker terminal; no source candidate enabled.

## Original Diagnostic

Source-only diagnostic, NOT a production shader change or accepted compiler
reproduction. No browser/device/GPU dispatch, default flag or cache changes.

Exact previously extracted current HLSL compiled with the same target/O3/IEEE/
row-major/HV2021 arguments plus diagnostic -fcgl produced317800B preopt bitcode.
The same compiler's -Odump emitted its actual ordered optimizer pass list.
Both commands completed exit0 without long optimization or GPU creation.

`native/tools/dxc-ir-probe.cpp` dynamically loads an explicitly absolute DLL
with restricted Windows DLL search policy and uses SDK IDxcOptimizer. Bounded
16MiB input, WRL COM owners outlived by DLL, checked HRESULTs, exclusive NEW
binary output. It is a local offline diagnostic, never part of game startup.
MSVC14.44/SDK26100 C++17 build passed after adding required COM headers;
initial missing-IUnknown build failed and was not executable evidence.

Print-only child13072exit0/96ms. Preopt IR has139definitions. Structural parser
`tools/analyze-dxc-ir.mjs` counts non-comment body lines/call-text rows, preserving
decorated names with @ characters. Two tests PASS. Largest initial function is
HLSLv_94/globalReliefHeaderOk:1978bodylines/462call-textrows. This is NOT a cost
proof and does NOT reopen rejected header caching/certificate/hoist variants.

Full ordered -Odump optimizer sequence child19844exit0/37.649s produced2881644B
raw bitcode. HOWEVER, dumpbin text differs from ordinary DXC output:

| Result | Normalized Text Bytes | SHA256 |
| --- | ---: | --- |
| Optimizer API output |20360853 |baca8023787d7b9cfb0e6c94fe7554be8b928ca449b63f80ac7792cc47b6758f |
| Ordinary matching Dawn/DXC |7751491 |386c1b18f2bf461edddee09ecacc502958dc9d3734ef6808706acde6e12a0ca3 |

Both have one final function. First dump attempt hit the explicit16MiB Node
buffer cap (ENOBUFS); a separate64MiB bounded text-read completed, establishing
the mismatch rather than treating truncated output as evidence. No same-job
restart. These are text comparisons, not proof of semantic inequality; the
required faithful-pipeline equivalence is nevertheless UNPROVEN.

Do NOT use intermediate API dumps to attribute the measured Dawn GVN/Jump cost
until the differing fcgl/resume/emission state is understood. Do NOT run more
unchanged complete compilation measurements or propose a source fix from this
unqualified pipeline. Inspect pause/resume optimizer configuration and IR
differences first. Main startup/FPS remains unresolved.

Evidence: docs/evidence/current-rhi-solar-ir-20261112.zip SHA
9ec31ea3403b1d0a991aac43ef19d1fcde8988a29179c2e186fe035c49d574f5,
including preopt/initial/full bitcode, source pass list/warnings, native helper
local build outputs and full-job receipt. No owned process/worker remains.
