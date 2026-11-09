# Forest Optics And Night Fog

## Methods

`engine/render/sun-lens-transmission.mjs` computes a per-view spectral medium
transmission:64-evaluation composite two-point Gaussian atmospheric column
quadrature and the existing analytic graded local-fog integral. F64 camera
and volume anchors subtract before local offsets; atmospheric camera/body
coordinates share the render origin. No global solar intensity scaling.

`shaders/webgpu/sun-lens-transmission.mjs` modifies ONLY solar ghost/streak
tints in existing output kernels. Explicit optional16B group2 is owned by
`rhi/sun-lens-transmission.mjs`; separate view-slot buffers prevent queue-write
aliasing. Browser forest capability enables it. Canonical default/native WGSL
and496B frame ABI stay unchanged. Existing geometry visibility stays separate;
this is NOT finite-disc visibility integration or extra attenuation of the
already fog-composed primary solar disk. Headlamp optics remain unchanged.

`engine/render/static-world-layer.mjs` now uses shared clear-air boundary
radiance instead of unconditional night floors. Browser forest supplies
authored body center/radius explicitly. This is NOT occluded sky/fog irradiance.

Forest volume's vertical radius increases40->160m without changing horizontal
extent or per-pixel sample count. At camera height2m, upward transmission was
0.0023926 despite almost opaque horizontal rays. New value1.6424e-8 fixes the
thin-layer explanation for visible stars; no night-only star deletion/threshold.
`tools/forest-night-fog-gpu.mjs` exercises the REAL fog owner with HDR32 stars:
old upward output0.076538 vs new4.76837e-7; Sun disabled and Sun below horizon
are identical, clear-medium control stays32. Metric alpha stays unchanged.

Ready forest raster lighting no longer computes discarded CPU box/anchor
shadow queries. `rhi.hasForestCharacterLighting()` admits this ONLY after
actual preparation, with ray-route/failure fallback preserved. Tests prove
zero old scene-ray calls for that route, not a measured whole-frame FPS gain.

## Evidence And Limits

Root D3D12 actual output pipeline compilation212.5ms; synthetic actual lens
ghost/streak/headlamp dispatches pass six controls, identity bitexact, spectral
max error4.77e-7, headlamp bitexact, errors0. Archive:
`docs/evidence/sun-lens-transmission-20261109/gpu.zip`, authenticated by
`tests/sun-lens-evidence.test.mjs`, which recomputes every raw channel.
Night owner archive: `docs/evidence/forest-night-fog-20261109/gpu.zip`, SHA256
`f88ba43d1c5acd2a770adc34bdfff97e92e187951c6920b55a167671d34b66df`.
Selected source closure was independently GPU-compiled/executed too; its
separate combined receipt is tracked in the selected release checkout.

Assembly passes; native offline check passes25.87s/59existing warnings.
Root final pre-night-height/CPU-demand full suite6082tests/6044pass/38skip/0fail;
later focused controls cover those additions. Do not call this full-current
root acceptance. Selected final suite/build/publication must be recorded
separately. Ordinary browser image/console/FPS, native optical parity, finite
Sun-disc geometry and genuine incident fog/occluded-sky irradiance remain OPEN.

Latest user reports sparse grass, stepped tree shadows and stutter. Dense
world-anchored tile/instance grass is an independent worker candidate, not
published. Shadow-map resolution/near-field coverage and full-frame performance
still need measured correction; neither is fixed by these optics changes.

## Selected Delivery

Selecteda16a00304 actually published: Deploy42663143302 SUCCESS, build129319672955
and deploy129321498663. Public trusted revision/HTML/bundle/UI bytes verified
in `.air-agents/forest-optics-public-verification-20261109.json`; local HTTPS4173
same revision, clean160.3s build, independent trusted verification. Selected
full3387tests/3347PASS/40skip/0fail; includes latest night-height/CPU-demand.
No ordinary browser image/FPS claim. Grass candidate6522a57bb is root research
ONLY,9CPU tests and actual pipeline compile76ms/errors0, NO instanced draw or
runtime integration. Coarse tree shadow quality remains OPEN too.
