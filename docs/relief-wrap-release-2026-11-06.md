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

## Actual Publication

Release `b58a9c823b0fc58bc47eef369369b191ace2d1a3`, tree
`4445093368744b44957a7ba2ffd8f3fa35ded8f5`, was non-force fast-forwarded to main.
Independent final review verified exactly the three paths, unchanged shader
blob versus the measured work commit, and no missing test dependencies. The
clean exported release blobs pass all4standalone seam tests, no skips.
Coordinator HEAD and ordinary index were preserved by a separate Git index.

[Deploy42215784599](https://github.com/Eye-Studio/air/actions/runs/42215784599)
completed SUCCESS at2026-11-06T12:16:13Z: build-push127885319424 and
deploy127886931596 successful; world-data-check skipped normally. The existing
20GiBdisk gate passed; no cleanup/retry/second deployment or Telegram diagnostic
was issued. Geographic stage preparation15/24/27/31 is actually CACHED
(terrain/imagery/pyramid/detail). Ordinary npm prebuild reverified existing packs;
this is not GPU shader-cache or startup evidence. Production frontend build89.2s.

Independent trusted HTTPS check:

```text
node tools/verify-web-release.mjs https://airengine.tech/ b58a9c823b0fc58bc47eef369369b191ace2d1a3
```

PASS: exact clean revision, landing/game HTML references, five bundle contents,
four UI asset hashes. BuiltAt2026-11-06T12:14:40.661Z;
app.b17355198c.js1818438B, character.e339d0eda0.js1026663B,
styles.be87a848e6.css10239B. Evidence in
`docs/evidence/relief-wrap-release-20261106/`: selected build/cache log and actual
public verifier JSON. This closes source delivery of this guard, NOT browser
GPU/image/FPS/startup acceptance or the full original goal. Runner post-build
free space is not measured here; no inference of unlimited future headroom.
