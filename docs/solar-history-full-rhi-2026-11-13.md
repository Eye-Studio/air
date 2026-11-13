# Frozen Solar History Through Full RHI

Follow-up: `solar-history-pair-2026-11-13.md` records paired cost, rejected
partial-cycle moving images, and the corrected canonical-warmup result. This
earlier capture remains pinned historical evidence, not current warmup proof.

## Result And Scope

Optional, default OFF. The authored stationary Rocket scene now executes the
finite-primary history through the real production framegraph, real terrain
field, Rocket mesh/textures, postprocessing and final offscreen presentation.
After twelve phases, final RGBA8 output is byte-identical to a canonical frame.
The 512x320 internal / 1024x640 output run measured nearest-rank GPU median
6.684672 ms and P95 7.143424 ms over 28 retained frames. There is NO paired
baseline timing or ordinary browser FPS acceptance. Camera/sampling were frozen.
The entire owned process took 184.45 seconds, including preparation: startup
and NVIDIA compilation requirements are not solved by this result.

## Actual Resource Failure And Correction

The initial full-RHI run failed pipeline layout validation. The common scene
layout exposes seven storage buffers; separate history bindings added two,
exceeding the requested device limit of eight. A scoped device check recorded
the exact nine-versus-eight validation error. Raising requested limits would
exclude some hardware and was not used.

The pass now selects `packed:true` in `rhi/solar-cycle-history.mjs`: one storage
allocation contains two disjoint FP32 history ranges. The high sixteen bits of
the phase uniform identify the previous half (0/1); low bits hold phase 0..11.
The shader reads only the previous range and writes only the next range. The
owner alone authenticates that half index. Publication/fence and discard rules
are unchanged. Memory remains `32*w*h+16` bytes, but a packed binding must fit
the full allocation within the device's binding-size limit.

The old two-binding archives remain historical evidence, pinned to their
executed source hashes; they are not current packed-owner qualification.
Fourteen new small-pass GPU pairs independently exercise packed composition.

## Integration Contracts

- `env/browser/modules.mjs` registers an opt-in factory/dispatch helper; no
  automatic owner creation or setting enables it.
- `rhi/webgpu-pro-pipelines.js` prepares through compiler admission, binds each
  owner to its exact renderer/source bank, and refuses incompatible source modes.
- `rhi/webgpu-frame-targets.js` replaces exactly one atmosphere dispatch, retaining
  the selected input group/output override and following output pass. It excludes
  mapped, cooperative, aerial-field and comparison graphs.
- `rhi/webgpu.js` accepts a full-target mono `atmosphereSolarHistory` request and
  appends every packed uniform byte AFTER final uniform mutations to caller scene
  identity. Coverage and stochastic ticks are not silently omitted.
- Caller must supply complete scene/depth/resource generations, submit the owned
  encoder, pass explicit GPU validation to `afterSubmit`, or permanently discard
  it. CPU handles/counts alone do not authenticate moving geometry or depth.
- Confirmed device loss permits discarding an unsubmitted pending update, so
  failed-device cleanup cannot deadlock behind the owner's live guard.

## Reproduction And Evidence

```powershell
$env:AIR_ATMOSPHERE_SOLAR_HISTORY_RHI='1'
node tools/rocket-rhi-frame-gpu.mjs <dawn-webgpu-index.js> <new-output-directory> . https://airengine.tech
```

The flag is isolated QA. `beforeRendererLoad` freezes stochastic sampling at
zero; this is declared in the contract receipt. The stationary authored fixture
and rigid-visibility bit supply scene identity; normal production identity is
NOT implemented. The real renderer still packs and compares all uniform bytes.

`docs/evidence/solar-history-full-rhi-20261113/gpu.zip` retains the accepted run,
raw final image pair, terrain packet, timings, source provenance and exact scoped
sources, plus the rejected layout receipt/error. Independent replay checks all
twelve phase tickets and subsequent reuse, raw equality, Rocket visibility
witness, timing quantiles, and recorded/current source agreement. The PNG was
also visually inspected. No GPU/texture-fallback errors were recorded.

The local data attempt failed TLS verification; the accepted run used public
HTTPS data without disabling certificate checks. Local server/build and browser
tabs were not changed. No production deployment follows this experiment.

## Next Acceptance

Measure canonical/candidate ABBA cohorts at the actual problematic view and
resolution; capture linear HDR as well as final output. Measure moving-view
invalidation: normal stochastic ticks conservatively reset this static protocol,
so the result does not yet establish a usable moving-view speedup. Preserve
startup, motion, sky, native and ordinary-browser acceptance gates.
