# Primary Sky View RHI Integration

Status: explicit local QA opt-in, defaults unchanged. No production promotion.
All prior gates in `primary-sky-view-owner-2026-11-16.md` remain in force.

## Source And Controls

`env/browser/primary-sky-view-policy.mjs` admits exactly one `framePerf=1` and
`primarySkyViewState=1` on loopback hosts, in an already dry, clear world scene.
It never disables water/clouds to make the route fit. `env/browser/modules.mjs`
registers the shared split builder/owner; app.js explicitly passes the option.
`rhi/webgpu.js` defaults false, validates compatibility before device work,
forwards the option and hooks actual submit, failed submit, abort and disposal.

`rhi/webgpu-pro-pipelines.js` creates bank-local producer sources and transforms
only DirectPrepare. Named leaf `primarySkyViewPrepare` uses the existing compiler
admission, pipeline cache and preparation checklist; Direct readiness awaits it
without nested compiler queue ownership. Consumer group3 is uniform16B; producer
uses scene0/empty1/empty2/storage3. No scene binding20 or FrameUniforms expansion.

The wrapped Direct transport prepares each slot on the ORIGINAL encoder, then
binds the uniform on DirectPrepare. Views retain distinct16B buffers (up to the
existing three uniform slots). Active-bank sources/pipelines cannot borrow an
older producer. Submit/discard closes the frame; disposal fences submitted work.
Unsupported water, cloud, cooperative/query and secondary-origin combinations
reject. Cloud enablement while opted in rejects; this QA route is not full
feature compatibility. No native activation or public settings toggle exists.

## Verification

24 targeted pipeline/owner/policy/headless-loader tests pass. Flag-false source
and descriptor fingerprints remain unchanged. Standard pass assembly succeeds;
assembly is not GPU compilation.

Actual production-RHI offscreen smoke test child17928 completed149.906s/errors0,
real v3 field, rocket mesh, texture atlases, base reflections, atmosphere, output,
post and display. Core/base ready; glossy/indirect intentionally idle. Final
image inspected, rocket visible; rigid-on/off differ at6358pixels. No captured
reference frame with the option off, so this does NOT prove final-image parity.

At authored render512x320/display1024x640,28post-warm samples yield medianGPU
6.946816ms/P957.012352ms; CPUsubmit median1.0747ms. These are frozen authored
offscreen values, not browser RAF/UI/streaming, normal-clock user FPS or a
candidate/reference speedup. Actual pass samples include the new producer.
API waits: primarySkyViewPrepare2.246s, DirectPrepare6.758s; unbalanced startup,
with other shaders still slow, not a cold-cache compiler-speed guarantee.

First child26708 failed before GPU because Node ignored the existing system
certificate store. `node --use-system-ca` verified HTTPS200. The successful
child inherited `NODE_OPTIONS=--use-system-ca`; TLS verification stayed enabled.
Archive retains the failed receipt, not a claimed shader failure.

`docs/evidence/primary-sky-view-full-rhi-20261116.zip`, SHA256
`bf122e962a5db7e66f263cef3373f675e713febd60975725c9a2e9d0d0993448`, contains raw
images, timings, field/frame/settings, source provenance and changed-source
snapshots. Replay recomputes image witnesses, quantiles and source hashes.
All worker/GPU jobs terminal. Next matched actual-RHI reference/opt-in frames,
moving/stereo/bank lifecycle, ordinary browser timing and portability. Do not
repeat this successful smoke test or deploy as an accepted FPS fix.
