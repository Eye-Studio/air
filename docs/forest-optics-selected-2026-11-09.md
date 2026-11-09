# Forest Optics And Night Fog Release

Shared methods: per-view CPU64-evaluation atmosphere column + analytic local
fog transmission, optional optical16B group2. Only solar lens ghost/streak
tints change; global Sun intensity, headlamp and fog-composed scene RGB do not.
Canonical default/native WGSL and496B frame ABI remain unchanged. Existing
geometry visibility remains canonical, not new finite-disc integration.

Static ground/tree ambient now follows shared clear-air boundary energy rather
than fixed night floors; authored body metadata supplies height/radial up.
This is NOT genuine occluded sky/fog incident irradiance.

Fog's vertical radius40->160m fixes a physically thin layer. Real fog-owner
D3D12 upward HDR32 star control: old0.076538, new4.76837e-7, no-Sun and
below-horizon-Sun identical; zero-density control32 and depth alpha unchanged.
No star deletion or night-only threshold. Source/sample count unchanged.

The ready forest raster route skips discarded CPU box/anchor lighting rays;
fallback/ray mode retain their old queries. Tests assert zero old scene-ray
calls on the ready route, not a measured FPS improvement.

## Verification

Isolated selected full suite3387tests/3347pass/40skip/0fail. Initial3342pass/
1fail was an exact pending-output shape guard; it now explicitly requires the
new owned source binding, not a relaxed wildcard. Later focused evidence9pass.
Root shared code prior data/CPU-additions passed6044tests/38skip/0fail; later
targeted tests and the selected full run cover the new additions.

Selected actual D3D12 optical output pipeline compiled with production scene/
finish/group2 layouts. Six synthetic lens controls pass; identity bitexact,
solar channels follow spectral transfer, headlamp remains bitexact, errors0.
Saved raw sources/packets/outputs and night controls:
`docs/evidence/forest-optics-selected-20261109/gpu.zip`. Evidence test authenticates
all hashes and recomputes every lens channel and night output maximum.

NOT ordinary browser image/console/FPS, native optical parity, finite-disc
geometry visibility, fog irradiance, dense grass or smooth near-field shadow
acceptance. Last two user reports remain OPEN and must not be closed by this
release. Build/public delivery will be recorded after actual completion.

## Delivery

Runtimea16a003042abaf344c6e7bc2d1342dd76ff7e9d2 published. Deploy42663143302
SUCCESS, build129319672955 / deploy129321498663. Trusted public HTTPS revision,
HTML, bundle hashes and UI assets verify in coordinator receipt
`.air-agents/forest-optics-public-verification-20261109.json`.
Public app.783cc41cd6.js / character.981209d93a.js. Local HTTPS4173 serves the
same revision, clean160.3s build app.6d815e1729.js, independently verified in
`.air-agents/forest-optics-local-verification-20261109.json`.
No ordinary browser image/console/FPS acceptance or new grass/shadow-quality
fix is implied. Do not repeat the successful deployment or Telegram tests.
