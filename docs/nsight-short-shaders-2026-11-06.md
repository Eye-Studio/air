# Bounded Shader Profile And Source-Correlation Limit

## Result

This is hardware diagnostic progress, not a renderer change or FPS fix.
Actual short-profile shader objects now have reported register/occupancy data:

| Stage File | Shader Hash | Registers / Thread | Theoretical Warp Limit | Reported Smem Bytes | CTA |
| --- | --- | ---: | ---: | ---: | --- |
| specularExpand | 0x6ad19d915da98d8d | 80 | 24 | 8448 | 8,8,1 |
| specularSolarLighting | 0x0beb244b7faa3dc0 | 96 | 20 | 9984 | 8,8,1 |
| specularPrepare | 0x62afca4c4d93cfdb | 50 | 32 | 0 | 8,8,1 |
| specularCompose | 0xc7339866db79b537 | 39 | 32 | 0 | 8,8,1 |
| specularLighting | 0xdc782ac637810d07 | 96 | 20 | 7936 | 8,8,1 |

These are Nsight's static reports, not measured occupancy, wall-time shares,
spill counts or proof that registers limit this workload. The limiting resource
tooltip was NOT captured. Do not assign a physical cause to the Smem values
without further evidence. Preserve distinction from prior regime-level sampled
warps/cycle. Nsight defines #Reg and #Warp separately in its
[Shader Profiler documentation](https://docs.nvidia.com/nsight-graphics/UserGuide/shader-profiler.html).

## Why A New Short Recording Was Necessary

The original 1106185829-byte trace loaded in Nsight UI process18984 until its
working set reached 23085797376 bytes, free physical memory1543304KiB, and
Responding=false. Only this coordinator-owned process was stopped. That avoids
repeating an unbounded load or asking the user to endure memory pressure.
No game process, user browser or system setting was touched.

One bounded replacement recorded the ORIGINAL retained217 capture, not a
candidate: SHA7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596,
same replay EXE SHA264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd.
The first CLI attempt rejected a nonexistent output directory before launch;
the directory was created and one actual recording ran. It completed/exported
successfully. Session57927 was polled terminal, no restart on observation timeout.

Configuration, installed Nsight Graphics2026.3.1 `ngfx.exe`:

```text
AIR_REPLAY_REPEATS=8 AIR_REPLAY_REHEAT=0
--activity "GPU Trace Profiler"
--exe <existing specular-replay.exe> --dir <workspace>
--args "\"<original217.airspc>\" vulkan profile-markers"
--output-dir <existing absolute output directory>
--no-timeout --start-after-submits 1 --limit-to-submits 1
--max-duration-ms 50 --trace-timeout 60
--architecture "Ampere GA10x" --metric-set-name "Top-Level Triage"
--real-time-shader-profiler --pc-samples-per-pm-interval-per-sm 4096
--auto-export --set-gpu-clocks unaltered --collect-screenshot 0
--disable-d3d12-debug-layer 0
```

The requested50ms is NOT a hard total-process/memory limit: actual report interval
is78.20ms, one parent/12records per stage/61regime records. HES unsupported on
Ampere is reported, not silently claimed active. No reheat, sparse sampling and
instrumentation mean this is NOT comparable to uninstrumented A/B/A cost gates.
Observed replay outputs retain native6b935978.../0nonfinite and original460browser
differences/max0.087890625/strictchildexit1. Profiler exit0 does not override it.

Replacement proprietary trace18443767bytes, SHA
`3468feae5e7e467310ee8fb4b0ef9780469022b8ce16744d585352f691570ec8`,
remains local `.air-agents/nsight-short-shaders-20261106/`. UI loaded successfully
at ~1.7..2.4GB working set. User-visible source/table read and CSV exports used
Computer Use on the installed profiler only. Closing UI released its process;
no profiler/replay remains. User restores GPU-counter restriction later; no
counter/clock/security/driver/TDR setting changed by us.

## Source Attribution Is Still Missing

All five shader objects show `Unknown HL/SPIRV`. The actual Expand source view
contains `OpSource WGSL`, `OpName` for pointHeightCoordinate and
intersectGlobalReliefDistance, and `OpLine` records. Thus the capture did NOT
simply omit all source/debug information. The UI's Show Disassembly option was
DISABLED. Exported SPIR-V DOES have sample-bearing instruction rows: independent
review found1453rows totaling743266samples. High-level WGSL correlation remains
unknown. Do not claim SASS hotspots or map the static register count to a
particular function. `OpLine`/`OpName` may support a source-derived mapping, which
must be checked separately rather than treating UnknownHL as absent metrics.

Independent source audit: locked wgpu24.0.5/core24.0.5/hal24.0.4/Naga24.0.0,
with local HAL/Naga patches. `native/src/bin/specular-replay.rs` uses an explicit
InstanceDescriptor with defaults, not from_env_or_default. WGPU_DEBUG alone is
therefore not an opt-in here. Core resource.rs retains WGSL when Instance DEBUG
is set; vendor HAL vulkan/adapter.rs maps it to SPIR-V WriterFlags DEBUG, and
vulkan/device.rs supplies source to Naga. Vendor Naga back/spv/writer.rs and
block.rs emit source/names/statement lines. Default flags depend on dependency
debug_assertions; host CPU debug symbols are not proof of shader debug mode.
The actual UI artifact proves embedded data in THIS recording regardless.
No new flag, source-language relabeling, validation or optimization change was
made. Source remains WGSL; mislabeling it GLSL would not create valid attribution.

## Evidence And Next Step

`docs/evidence/nsight-short-shaders-20261106/` retains lossless shader-pipelines.csv.gz
(raw CRLF bytes) and a Git-normalized shader-pipelines.csv test fixture,
compressed source CSV, regime/event TSVs and CLI log. Host-identifying REPRO_INFO
and proprietary trace containers are excluded. Raw pipeline SHA
`46cf1164e6d0a560c23cddbf2a216a796d75d809706d45a22ea5e94564bbec3c`;
source CSV SHA `ab504233043febbde2cbfefb1951c21c08db307dbed74e2bb6e6e505daffa4a6`.
The pipeline CSV's trailing fields do not align with its headers; only the
verified prefix may be interpreted. Preserve the raw anomaly, do not zip all
headers/cells or infer stall percentages from shifted columns.

`tools/analyze-nsight-pipelines.mjs` validates only the exact first11-column
layout, positive CTA dimensions, finite normalized samples and nonnegative
integer resource counts. It bounds4MiB/10000records including header, reads a
fixed maximum even if the file grows, and decodes UTF8 fatally. Unsupported tails
are preserved but NEVER mapped, even when counts match. Actual43-column header
has six row widths43/43/42/43/43/43; the unattributed row exposes the count mismatch.
Other rows have equal widths but still must NOT be interpreted by column zip.
Use `node tools/analyze-nsight-pipelines.mjs FILE.csv`; generated pipeline-prefix.json
retains normalized sample fractions without presenting them as wall-time shares.
The mandatory tracked fixture makes this test portable rather than a local skip.
25focused Node testsPASS/0skips (new pipeline8 + regime11 + PCSampler6). No full
web/Cargo build needed for this reader alone. Subsequent shared-wrap change has
separate build/acceptance evidence in docs/relief-wrap-fast-path-2026-11-06.md.
One Codex worker
audited debug-source flow and implemented prefix reader/tests; coordinator
performed hardware/UI work, reviewed/integrated and added explicit report scope.
No paid Cursor retry.

The hottest exported SPIR-V instruction row5434 is signed remainder71399samples;
row5429 has32889, row5410 a float load25503. They are not hardware-PC/SASS
attribution, percentages of GPU time or proof that deleting a named operation
will recover the corresponding sample share. The canonical seam-safe wrap uses
one nonnegative remainder per call (not an old double-modulo formula). A new
integer guard can return exact in-range/one-period-neighbor indexes before that
original fallback, without approximating terrain or angles. Subsequent separate
Vulkan/DX12 A/B/A gates pass and shared integration is recorded in
docs/relief-wrap-fast-path-2026-11-06.md.

NEXT: ordinary browser/whole-frame verification of shared exact-wrap integration;
its retained-component improvement is not proof of restored scene performance.
Do not reload the large trace unchanged, repeat rejected hierarchy variants or
change clocks/security to obtain better-looking numbers. No browser visual/FPS
gate or deployment in this checkpoint; shared-source activation is separately
documented, not a completed public release.
