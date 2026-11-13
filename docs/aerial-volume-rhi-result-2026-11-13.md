# Camera-volume full-RHI HDR result

Protocol d748d7040, source/owner milestone2abb241a0. One owned RTX3060Ti/D3D12
process23712 completed0 in343758.1039ms, deadlineExpired=false/killError=null.
No restart or ordinary browser/server change. SourceRoot9516f7a29 plus the four
explicit pinned QA additions, fixed16/32/far1000000m/scale1m/64MiB configuration.
No source/config or threshold tuning during this run.

All12same-frame stored HDR pairs PASS. Independent raw replay reproduces every
reported analysis under the original1e-4+.01*max(abs(reference),.01) threshold.
Max absolute error.00048828125; max reported relative error.0011444091796875.
No failed RGB components; finite RGBA. Independent Popper CPU replay agrees.

Actual12complete comparison frames contain canonical +volume producer/resolve
pass timings; receipt12successful encodes,1source build,4layout adaptations.
Core/reflections ready and point-pair-v3-v4 admitted. Source set, frame, asset
bytes and relief packet match the earlier qualified canonical reference except
the declared quarter-coverage policy. Four added volume source bytes are pinned
and archived separately, not misrepresented as part of the older checkout.

This proves a narrow complete-RHI execution/HDR gate, before late rigid
composition. It does NOT prove per-pixel LUT reuse rate: fallback may dominate.
It does NOT qualify final display/movement, whole-frame cost, ordinary FPS,
cold startup, browser streaming or native/Metal. No default activation/deployment.
Comparison frames intentionally execute extra work, so their timings are NOT
performance evidence. Paired cost protocol is separate.

Archive `docs/evidence/aerial-volume-rhi-hdr-20261113/capture.zip`,17052803bytes,
SHA256 a9e4aa0062b1171c69abdd6f8c6795b6da289840774f245f5b06c63c77af1991.
Extract to a fresh directory; run `node tools/verify-aerial-volume-rhi.mjs
<extracted>/aerial-volume-rhi-hdr-20261113`. Expected evidenceValid/accepted=true.
Tool replay authenticates source/packet/assets, original metrics and actual
volume pass roles, not merely a stored green summary. Cost remains OPEN.
