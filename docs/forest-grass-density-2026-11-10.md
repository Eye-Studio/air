# Denser Forest Grass

Browser forest selects matched `dense` CPU/GPU profiles. Standard remains
byte-identical for historical controls. No new shader variant.

`engine/render/forest-grass-instances.mjs`:2304tufts/8x8m tile =36/m2, three
times standard768/12m2. Height18..50cm (previous14..38), half-width3..6cm
(previous1.8..4). Same two triangles per tuft, fixed local tiles, deterministic
rank LOD12..32m. Actual terrain triangle height queries retained. Max active
32768instances/65536triangles unchanged; ONE new tile/frame across all views.

`rhi/forest-grass-pass.mjs` checks explicit profile/domain/per-tile capacity,
retaining global caps, packed uploads and fenced ownership. `rhi/webgpu.js`
opts into dense for BOTH cover and pass. Existing toggle/OFF remains unchanged.

Actual1280x720 static forest/grass/cascade/fog controls: near10630 ->31896tufts,
290303changed depth pixels,288314genuinely nearer by>5mm, NONE farther. Real
geometry fills ground, not a texture. Viewed raw before/after PNGs show denser
near cover. Observed warm grass pass generally0.065536ms with coarse timer;
zeros are quantized, not free. This is NOT full-game/Mac FPS measurement.

Standard before-run matches all87prior runtime binaries. Root/selected dense
runs agree on all87binaries, errors0. Same tree maps, lighting and fog. No
ordinary browser/astronaut/post/UI or native dense-grass parity acceptance.

Raw near HDR/hit pairs +compact all-pass timestamps/source/telemetry:
docs/evidence/forest-grass-density-20261110/gpu.zip SHA256
00c3406ef8614051a60b27cad732016a81c12a937c4a4c36d871e56074ee5f7b.
Tests authenticate all retained bytes and recompute coverage/timings; not every
full-frame control image is retained. Full raw data remain local .air-agents.

Root full6185PASS/38skip; selected full3429PASS/41skip, errors0; plus focused
archive/host checks. One bounded Codex specialist implemented profile/tests,
coordinator integrated and checked actual images/GPU. Worker CLOSED; no paid
Cursor retry. Full original goal remains ACTIVE/incomplete.
