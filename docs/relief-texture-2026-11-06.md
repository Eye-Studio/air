# Integer Texture Relief Transport: Cost Rejected

## Experiment

Named Dawn pass profiling (nsight-dawn-pass-ranges-2026-11-06.md) exposed higher
L1TEX scoreboard rates in the split root path. Those counters did not establish
a cause. This experiment changes ONE physical memory transport, not traversal,
ray origins, sample count, terrain interpolation or optical integration.

tools/relief-texture-candidate.mjs converts the readonly binding18 f32 array to
an r32uint texture, width1024, with a binding19 uniform carrying the EXACT
logical float count. Integer textureLoad followed by bitcast<f32> preserves
raw words without filtering, normalized formats, float texture conversion or
mips. All original index expressions survive, including nested reads; only
array reads/arrayLength sites change. A balanced source scanner rejects writes,
pointers, collisions and unsupported uses. Layouts/caller objects are cloned.

The candidate explicitly returns zero for indices outside the logical count.
This is a QA contract, not proof of equivalent malformed-packet/OOB behavior
on every backend. Actual retained Dawn HLSL (.air-agents/dawn-solar-20261106.hlsl)
uses ByteAddressBuffer v_10.Load(index*4) for this binding, not clamp-last.
Direct3D's documented Load behavior is context in
[Microsoft HLSL Load](https://learn.microsoft.com/en-us/windows/win32/direct3dhlsl/dx-graphics-hlsl-to-load),
not proof of universal WebGPU/Metal behavior. No bounds/validation toggle changes.

No shared production shader factory, ordinary scene, host owner or rendering
setting changed. The new factory and runner are tools-only.

## Actual GPU Gates

One bounded standalone Dawn0.6.2/D3D12 RTX3060Ti run completed exit0 in45.061s,
.air-agents/relief-texture-20261106, errors=[]/cleanupErrors=[]. Nsight did NOT
run. Original/published capture and exact Solar-input pins are unchanged from
sky-query-compaction-2026-11-06.md. The selected Prepare query input is separately
pinned:366816bytes/SHA0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d.

- All5158961words/20635844bytes of captured field pass a real compute shader
  texture-load/float-bitcast roundtrip. Texture1024x5039, trailing975words zero.
  Field SHA1a76f94b9a178bb843e4c7945ddbd12caf17963be0081d92b962599d6e82d54b.
- All11463selected Prepare rays match canonical storage roots bitwise, including
  5719positive hits and0nonfinite. Root SHA0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36.
- Zeroed direction words produce11463exact -1misses; omitted root dispatch keeps
  all11463poisons. Review found the initial runner acceptance allowed negative
  infinity; final code requires exact -1. Retained actual outputs independently
  satisfy the stronger check, so no identical GPU run was repeated.
- Full262144-word sky color, including inactive poison, matches canonical storage
  output SHA02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d.

This adds positive-hit and full-field word coverage absent from the first-sky
all-miss fixture. It is still one immutable snapshot, not arbitrary camera/
terrain packets, native Vulkan/Metal, ordinary full-frame or whole-goal acceptance.
The full-word probe visits valid indices only; OOB-zero behavior was not executed
on GPU. Source contracts cover that helper branch, not runtime portability.

## Cost Result

One device/process, four modes, ten discarded warmup and ten measured rounds;
rotated/reversed ordering and exact output comparison after EVERY dispatch.
Single-pass GPU timestamps include each complete compared component:

| Component | Storage Median ms | Texture Median ms |
| --- | ---: | ---: |
| Selected root batch | 2.818048 | 3.670016 |
| Complete captured sky color | 1.048576 | 1.441792 |

Texture is30.23%/37.5%slower respectively, not a useful optimization. A timing
regime change occurs around round13; raw within-run samples retain the failure
in both regimes. Clocks were not sampled or changed. No foreground/browser FPS
or bandwidth/occupancy/causal stall claim is inferred from these numbers.
Initial upload/texture residency and the one-time roundtrip are separate work,
not included in these dispatch timestamps. Those unmeasured costs cannot rescue
a component that is already slower.

Observed pipeline creation milliseconds: root1522.976/textureRoot3476.619,
reference10210.570/textureReference23387.424; probe7.496. Compilation also got
worse. This is not a cold-cache/universal compiler benchmark.

## Evidence And Continuation

docs/evidence/relief-texture-20261106 retains the exact generated stages/layouts,
report, guard and8raw artifacts losslessly (~10.9MB, mainly the field transport).
The probe output is the canonical field byte stream, not duplicated visual
assets. tools/verify-relief-texture-readback.mjs checks retained consistency
independently; source/semantic-mutant tests remain distinct from GPU execution.
56focused Node tests pass/0fail/0skip (23candidate source,19independent readback,
14guard/routing). The verifier checks exact changed miss bits, finite positive
roots, all field/query bits and rehashed semantic mutants, not report flags alone.
Expanded263test suite passes0fail/0skip; log retained as tests.log.gz. Ordinary
pass assembly also succeeds, not a full app build/image/FPS or native execution.

Reproduce with native/tools/profile-dawn-sky.ps1 -Standalone -ReliefTexture
-RootQueries <pinned queries.bin> plus the existing mandatory capture/module/
fresh output arguments. Other diagnostic modes and orphan RootQueries reject.
No optional GPU features beyond timestamp-query when supported, and no security,
counter, driver, TDR or optimization-policy changes. Owned process4924 is terminal.

Do not activate this format or sweep texture widths/formats/helper spellings
without new evidence. The result rejects this concrete guarded integer-texture
transport, not all memory optimizations. Next investigate the source-field
dependency chain/generated-code behavior rather than assume a texture cache
automatically fixes latency. Original performance/quality/platform goal is OPEN.
No production activation or deployment.
