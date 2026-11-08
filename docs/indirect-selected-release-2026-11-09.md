# Selected atmospheric indirect release

## Implementation And Publication

Runtime `75fc1a9955e476883fa8eadb861ea53ead0f9706`, based on clean main
`cba02ca741e19d2898f6925940cb3c64b659e30a`, is published on airengine.tech.
GitHub deployment 42532561213 succeeded; independent trusted HTTPS verification
confirmed that exact revision, landing/game entrypoints, bundles and UI assets.
Public app is `app.6c10c703b1.js`, character `character.23348c4bc8.js`.
Do not repeat this deployment or send extra Telegram network-test cards.

Only ray-atmosphere.js, ray-sky.js, ray-shading.js, ray-pass-manifest.js and
their selected-release test changed. Sky radiance originates at the actual
secondary receiver, not the camera. One-bounce transport removes the arbitrary
0.32 suppression, 1.15 miss boost and unoccluded 0.030 secondary-hit sky fill.
Sun work is demand-guarded only in the physical indirect variant. This applies
to the existing path/indirect pass, not every direct-only rendering mode.

Across four profiles all 52 non-indirect outputs remain byte-identical to main;
only four indirect outputs change. An initial overbroad Sun guard broke nine
frozen-source tests. Scoping the implementation fixed them without changing
the frozen expectations. The sky-field cache, bounded-secondary experiment,
box-exit normal change, research optics and native frontend were NOT promoted.

## Evidence

`docs/evidence/indirect-selected-release-20261109/index.json` authenticates raw
capture bytes and explicitly references identical earlier evidence instead of
duplicating it. `tests/indirect-selected-release-evidence.test.mjs` checks hashes,
source selection, acceptance limits, build, deployment and preparation-cache logs.

- Selected full Node suite: 3212 pass, 40 skip, zero failures, 54.388 seconds.
- Naga: 152 standalone modules passed; liquid-interface.wgsl is an excluded
  resource-dependent helper fragment, not a standalone shader. This is not GPU execution.
- Actual selected-source D3D12 image: 128x96, actual Earth factory/DEM, house
  and props, canonical trace/direct-reference/indirect, 16-dispatch means;
  owned child exited zero after 77.02 seconds, no GPU errors. Geometry and
  terrain match the fixture; selected tracked source was clean.
- Clean local build: 130.4 seconds. Generated physics JS/WASM inputs came from
  the prior clean main build; the missing-input guard was not disabled.
- All four actual terrain/imagery preparation stages were CACHED in the build
  job (41 CACHED lines total). This is data preparation, not shader binary caching.

## Open Gates

The retained image is still noisy: qualityAccepted is false. It uses neutral
material placeholders, no astronaut, reflections, optics or atmosphere composite,
and is not the ordinary frontend graph. The approximately 54-second compilation
belongs to the combined QA direct-reference kernel, NOT production tiled direct.
No ordinary browser FPS, full-scene visual acceptance or native parity is claimed.
Analytic low-variance sky visibility/irradiance and affordable full-frame path
transport remain required. The full platform-parity goal remains ACTIVE.

Research follow-up: root Node suite 5453 pass, 38 skip, zero failures in
118.745 seconds (`.indirect-release-root-tests-20261109.log`); the packer test
added during that run passed separately with all three receipt tests. Main
documentation HEAD `0917812b9` was pushed without a second runtime deployment.
