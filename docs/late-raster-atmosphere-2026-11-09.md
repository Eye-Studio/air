# Late Raster Atmospheric Transport

Independent review of19136507e found two real release blockers: first Sun-off
Compare view disabled the shared map for later Sun-on views; new raster ground
also overwrote already atmosphere-composed ray terrain without receiving its
own camera-leg planetary transport. The latter was an existing tree/character
limitation newly extended to the whole authored ground.

## Methods

`rhi/webgpu.js:drawRigidSurfaces` now builds the immutable geometry map lazily
on the first view actually requesting Sun AND shadows. Receiver enablement is
still per-view. A first Sun-off view uses the ordinary disabled-map fallback;
it does not poison later views or incur an unused map draw. Four extracted-host
tests cover both Compare orders, both-off, shadow toggles and once-per-frame draw.

`shaders/webgpu/late-raster-atmosphere.mjs` replaces ONLY the compute entry in
an assembled canonical atmosphere module, then uses the ordinary dependency
selector. Density,12-segment integration,4-sample solar optical depth, body
intersection and Rayleigh/Mie phase formulas are unchanged. It filters material
bit16, preserves HDR alpha and skips pixels outside the current view, ordinary
ray pixels and underwater atmospheric transport. No tone/glow/lens or local
fog integration is repeated. This is camera-leg transport, NOT surface sky GI.

`rhi/late-raster-atmosphere.mjs` creates a pipeline using exported Pro resource
contracts. Scene uniform/geometry and target bind groups remain borrowed; there
is no new frame ABI or copied physics/planet shader. Forest preparation owns
this optional job alongside local fog; close drains it before device release.
`copyLateRasterAtmosphereInput` snapshots the current view HDR into existing
fxTemp. The dedicated pass runs after ground/vegetation/character and before
local fog. Other scenes do not prepare or dispatch it. Native host integration
remains open; the shared module does not imply native activation.

## Evidence And Limits

`tools/late-raster-atmosphere-gpu.mjs` uses the actual owner and actual Pro
scene/target contract on D3D12. Preserved receipt in
`docs/evidence/late-raster-atmosphere-20261109/` authenticates canonical and
executed WGSL, all inputs/outputs and source snapshots. A61x7 right-eye view
inside128x8 targets changes all217late pixels;807ordinary/left-eye/border pixels
remain poison. Disabled atmosphere is exact identity for late pixels; alpha is
bitexact. Zero GPU errors after cleanup. Pipeline creation780ms in this run,
NOT startup/FPS. Unit checks compare all four integration functions byte-exact
and reject ambiguous entry transforms.11focused source/GPU-receipt/Compare
tests pass. Broader selected-release integration remains a separate gate.

No clouds in this clear-forest camera leg, no dense-fog multiple scattering,
surface sky irradiance or fog-extinguished lens ghosts. Normal browser image,
whole-frame cost and native parity are NOT accepted by this isolated receipt.
