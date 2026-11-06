# Exact Longitude Wrap Release

## Scope And Evidence

Prepared against main `61e0d9192beaf9054c403adc6af494d057d7ab88`.
Only production delta: ten lines in shared
`shaders/webgpu/global-relief.js::globalReliefWrapX`. In-range indexes and
one-period seam neighbors bypass integer remainder; the original seam-safe
nonnegative-remainder fallback remains unchanged. No scene, asset, ABI, feature,
float-math, sample-count or tracing-budget change. Browser/native share this source.

For positive i32 width, the new admitted operations are overflow-safe: cx-width
only after cx>=width, cx+width only for -width<=cx<0, and -width is representable.
No 2*width or -cx is evaluated. Other inputs retain the original fallback.
The standalone shared-body seam tests use an independent BigInt oracle, signed
extrema, wide widths and the reproduced unsigned-backend negative-remainder
control. They additionally observe zero remainder calls for the admitted domain.
QA-only capture/measurement dependencies are deliberately excluded from release.

Source/proof/retained raw A/B/A logs and full method are in
[verified work commit d16fac735](https://github.com/Eye-Studio/air/commit/d16fac73585176d0dad92ec538a873f2141eb7b5).
Same EXE/original retained217,20draws/arm,16reheats,first4excluded:

| Backend | Before Median ms | Candidate Median ms | After Median ms |
| --- | ---: | ---: | ---: |
| Vulkan | 20.456032 | 19.010976 | 20.578208 |
| DirectX 12 | 16.459264 | 15.385600 | 16.459776 |

Both fixed5% gates pass against BOTH controls: Vulkan7.06..7.62%, DX12~6.52%.
All120nativeoutputs retain their respective baseline hashes, zero nonfinite.
Original browser/native differences remain460halfwords Vulkan/323DX12; strict
replay exit1 is NOT waived. This is component cost, not whole-scene browser FPS.
Independent integer/source review,55focusedNode tests, sharedassembly,
actual five-module Naga validation and Vk/DX12pipelines passed. Web build155.8s
and offline native check14.59s passed in the source worktree. Clean-release
provenance, CI and public bytes must be checked separately after publication.

## Publication Gate

Public at preparation time is `d9d393548d0c8abd0d8241f35cf96f10a77dda0c`,
trusted HTTPS clean build2026-11-06T04:57:51.147Z. No existing workflow was live.
Promotion uses a fresh main-parent tree with exact selected blobs, no force push,
no broad branch merge and no mutation of the coordinator's ordinary index/HEAD.
Only shader, standalone seam tests and this receipt are selected.

Browser Use is unavailable in this session. Prior browser URL safety stops are
not bypassed through another automation channel. Therefore no new ordinary
browser image/frame-time/startup acceptance is claimed, before or after release.
Native replay checks and exact scalar identity reduce regression risk but do
not establish Chrome/Dawn/Metal performance. Full Earth100FPS, shader startup,
water/geography/native/mobile/XR/store requirements remain OPEN.
