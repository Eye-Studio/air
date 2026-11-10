# Rocket Production RHI Profile

## What Actually Ran

`tools/rocket-rhi-frame-gpu.mjs` executed the production WebGPU RHI through
`tools/helpers/headless-rhi-host.mjs`, not the earlier hand-assembled core.
The loader registers real IIFE/ESM factories from the explicitly selected
checkout; it does not import the browser app or mock rendering/pipelines.
The host supplies offscreen final-display textures and image decoding.

Selected source HEAD was clean `77463a9bee486b03e5a4cae0e213d383cac02646`,
a docs-only successor to published runtime `261b0b2b1bd66e9b8accca8153c28ecf8148060b`.
The capture retains 168 exact production source snapshots and hashes.
Host hardware survey: RTX 3060 Ti, driver 621.14, 8192 MiB. Dawn requested
the high-performance D3D12 adapter and rejected a fallback adapter.

The authored pad camera used real single-point-v3 terrain, the resident patch,
31 spheres/13 boxes, actual 9040-triangle Rocket mesh and atlas, day/night maps,
reflection preparation, late rigid depth copy/draw, final output, post/history
and blit. Render target 512x320; final offscreen display 1024x640. DOF, GI and
autoexposure were explicitly off, AA and default lens flags on, motion blur
0.35, sharpening 0.35. No character or plume exists in this idle Rocket preset.

This is NOT captured user browser state. No tab was controlled, reloaded or
closed, and no browser-policy workaround was used. Native FFmpeg image decode
and Lanczos resize implement the image-transfer port; they do not establish
pixel equivalence to browser canvas resize. The actual terrain packet itself
was not retained; original request hashes and fixture inputs were retained.

## Results

Owned child 25188 exited 0 after 146.727 s, not a deadline. Core and base
reflections were explicitly ready before measurement. Forty main frames ran:
12 warmup, 28 measured. Two later image controls proved the real Rocket draw:
6358 final display pixels change when it is omitted. Both final images were
inspected; GPU errors and texture warnings are empty.

| Measured Boundary | Median ms | P95 ms |
| --- | --- | --- |
| Full production encoder | 6.553600 | 7.012352 |
| CPU encode/submit | 0.933400 | 1.471200 |
| CPU encode through GPU fence | 8.017700 | 12.745800 |
| Primary | 3.473408 | 3.801088 |
| Direct | 0.851968 | 0.917504 |
| Specular | 0.589824 | 0.655360 |
| Atmosphere | 1.179648 | 1.310720 |
| Final output | 0.196608 | 0.262144 |

Rigid/post/blit leaves approach timestamp quantization; zero ticks are not
proof of zero work. The full-encoder boundary includes the depth copy and
other untimed commands. All 28 measured frames allocate zero buffers/textures,
perform no image uploads, and write 531712 buffer bytes each. No steady idle
allocation or full relief reupload loop appeared in this bounded preset.

Actual compiler log identifies the long leaves: `directLighting` 42.751 s,
`specularLighting` 45.033 s, `specularSolarLighting` 24.260 s. These are pipeline
operation durations, not a claim of isolated compiler CPU time; other pipeline
work and host contention can overlap. Primary compiled in 3.289 s. Do not
generalize that every shader is slow, or mistake the approximately 147 s
startup for the measured steady-state GPU cost.

## Acceptance And Retained Failures

Evidence: `docs/evidence/rocket-full-rhi-20261111/capture.json.gz` and manifest.
Archive: 630949 bytes, SHA-256
`c1fc93dcf53d599de4cf255431967c41b6deda426b780d16a3bdd21216857968`.
It retains raw timing samples, resource counts, ready states, lossless images,
input settings, source snapshots, original tool source and failure logs.

`tools/rocket-rhi-evidence.mjs` independently validates source/image identities,
GPU stages, nonblack image/omission witnesses, absence of warnings, and raw
timing summaries. Its result uses the 28 measured main frames. The original
harness report's aggregate includes two later image controls; do not use that
30-sample aggregate as the steady-state cohort. Tests reject fallback textures,
missing passes, truncated timers, recurring allocations, deadlined owners and
fabricated all-black identical captures.

The subsequent tool-only maintenance fixes future report cohort slicing,
records non-enumerable adapter info explicitly, captures source snapshots before
construction and retains the actual relief packet on future runs. It does not
retroactively add data to this immutable capture; no unchanged GPU rerun was
performed for those artifact-only fixes.

Earlier attempts remain explicitly failed: function-shaped Dawn enum rejection;
decoder memory-limit/required-input mistakes with a masked error; a coordinator
stop after identifying missing point-frame/late-rigid inputs; and a zero-exit
image capture that silently fell back after unavailable canvas resize. A zero
exit was not sufficient acceptance. The final probe now rejects texture
fallbacks before expensive compilation. Point-frame and late-rigid input tests
and cross-VM typed-array tests prevent those known fixture mistakes.

Fourteen focused tests passed, zero skipped/failed, 1.596 s. No application,
shader or native code changed this turn; no build or deployment was repeated.
All owned child/FFmpeg processes and the bounded platform worker are terminal.

## Still Open

The reported browser 3 FPS was not reproduced or closed. This preset excludes
browser RAF/UI, live streaming/decode/upload transitions, actual persisted
settings, larger targets, path tracing and other platforms. It narrows the
previous unknown late-frame cost but does not establish the user's frame time.
Next investigate the three identified compiler leaves and, when authorized
browser control is available, compare its actual resolution/settings, active
source bank and full encoder/CPU scheduling against this evidence. Do not rerun
the unchanged small preset or publish a speculative quality reduction as a fix.
