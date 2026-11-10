# Rocket View Direction And Imagery CPU Attribution

The reported roughly3FPS launchpad frame remains unresolved. This narrows the
next investigation; it is not a release/FPS acceptance report.

## Actual GPU Direction Sweep

`tools/rocket-rhi-frame-gpu.mjs` with `AIR_ROCKET_VIEW_SWEEP=1` executes the
unchanged selected production RHI from77463a9be (runtime261b), actual v3 field,
Rocket mesh/atlas, reflections, rigid draw, atmosphere, output/post/blit. Position,
scene, projection and resolution are retained; camera bases rotate to -45/0/+45
degrees relative to local surface up. RTX3060Ti, D3D12 driver32.0.16.2114.
Render512x320/display1024x640,12warm+28measured frames per direction, sequential.

| View | Full GPU Median / P95 | Primary Trace Median | Atmosphere Median |
| --- | --- | --- | --- |
| Ground | 3.211264 / 3.211264 ms | 0.327680 ms | 1.310720 ms |
| Horizon | 7.143424 / 7.274496 ms | 4.653056 ms | 0.720896 ms |
| Sky | 2.162688 / 2.162688 ms | 0.262144 ms | 0 ms |

CPU submission medians0.8420/0.8148/0.8017ms. No measured buffer/texture
allocations or image uploads; no GPU errors or texture warnings. Owner25756
exit0,153.104s including startup. Horizon PNG inspected: real rocket, ground
and sky present, not a black/failed render. The ray-primary cost grows >14x
versus downward view; atmospheric integration does not cause that increase.
This is not a proof that all primary cost is terrain, nor a browser333ms frame.
No live streaming, smoke, user settings, browser RAF or other resolution measured.

`tools/helpers/rocket-view-sweep.mjs` preserves camera basis handedness and
unchanged position/projection. `tools/rocket-rhi-view-evidence.mjs` independently
checks all40complete raw GPU samples,28CPU/resource samples, exact actual poses,
three nonblack/distinct PNG readbacks and their hashes. Five tests pass including
tampered pose/pass/image/resource rejection and main rigid omission controls.

Archive `docs/evidence/rocket-view-sweep-20261111/captures.json.gz` is137385B,
SHA256 `05abf7070f143ac29d9793d456f5618cc252239fe7879eb45503cfcee267c43a`.
Its parent is the authenticated earlier local-query archive. Actual production
source hashes and historical LF/CRLF restoration are retained. The small tools
camera helper was not snapshotted at run start; recorded actual camera vectors
are independently checked against its current tested formula. Future captures
also snapshot that helper. Do not repin this run's original tool snapshot.

## CPU Photo Publication

Read-only source audit found repeated per-frame detail planning before the
pending/resident guard in `env/browser/planet-imagery.mjs::update`. Stable terrain
uploads have identity guards; no unconditional stationary terrain reload found.
Progressive imagery intentionally republishes finer tile sets, rebuilding the
whole1024square atlas on the main thread and then uploading/mip-generating it.

`tools/planet-imagery-composite-cpu-profile.mjs` runs the actual shared linear
straight-alpha compositor with synthetic deterministic4parent/0,4,8detail
512px tiles and1024px output, retaining the host's16-row geographic slicing.
One warmup plus three measured publications per case; no GPU jobs overlap.

| Details | Median Active CPU / Publication | Median Wall Including Timer Yields | Active Batch P95 / Max |
| --- | --- | --- | --- |
| 0 | 240.0292 ms | 962.2669 ms | 6.3865 / 9.6270 ms |
| 4 | 308.9403 ms | 977.9640 ms | 7.5271 / 9.3392 ms |
| 8 | 358.0555 ms | 994.2122 ms | 7.4177 / 15.6056 ms |

Wall time includes Node setTimeout(0), NOT the browser host's scheduler; do not
call it a browser second-long stall. CPU work is distributed across64batches;
these results do not explain a continuous333ms frame. Bitmap decode/readback,
transfer, GPU upload/mips, live acquisition and rendering are excluded.

Archive `docs/evidence/planet-imagery-composite-cpu-20261111/capture.json.gz`
is40362B, SHA256
`b7f0ebc8f9fc97d1c749d336bc5321592c420b8a75cda9c212199b27a9b3802d`.
It retains raw batch/wall times, fixture hashes and exact pre-worker sources;
the old host source is restored only when its historical Git bytes match the
recorded hash. Seven fixture/protocol/evidence tests pass.

Next: move this exact publication algorithm off the browser render/input thread
with bounded worker ownership/cancellation and byte-parity tests. Separately,
investigate conservative primary terrain traversal at grazing view directions.
Do not reduce terrain fidelity, disable atmosphere/reflections or treat either
microbenchmark as an ordinary gameplay acceptance gate.
