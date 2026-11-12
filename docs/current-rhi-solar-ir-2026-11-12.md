# Current Solar Intermediate IR: Equivalence Not Established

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
