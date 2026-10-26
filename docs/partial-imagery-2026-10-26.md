# Progressive Planetary Photo Children

This milestone improves actual planetary photo residency. It is not completed
whole-world detailed terrain or offline coverage.

## Data And Transfer Evidence

NASA WMS and WMTS responses began but stalled after roughly8..15KB. A12s HTTP2
probe also received only15688/54579B; protocol switching did not solve it.
A64px WMS fragment of the SAME geographic source completed805B in0.6s via curl.
No TLS validation, browser protection, global DNS or VPN settings were changed.
Official shard alias documentation:
https://nasa-gibs.github.io/gibs-api-docs/access-advanced-topics/#domain-sharding

`tools/imagery-fragments.mjs` subdivides canonical512px geographic tiles into
bounded north-first fragments; validates JPEG/type/bytes/dimensions, stitches
RGBA and re-encodes JPEG95. Pure JS dev-only jpeg-js0.4.4; source resolution is
STILL500m, not output pixel spacing. The existing downloader supports explicit
`--window=46.5,9.5 --fragment-size=64 --transport=curl`. At most two hidden curl
children, one per offline worker; never browser/runtime curl. Source endpoint
is allowlisted HTTPS, no credentials/port/shell. One timeout retry per fragment,
fresh stdout buffer (curl --retry on stdout can concatenate partial JPEGs).
Complete tiles checkpoint with SHA/provenance and resume without redownload.
This is an explicit offline workaround, not the default game fetch method.

Actual permanent results in assets/world/imagery/nasa-blue-marble/7:
- 135/30.jpg89838B and134/31.jpg72050B, source-fragment provenance in manifest.
- 134/30 and135/31 remain MISSING: repeatable zero-byte fragment timeouts.
- Two bounded acquisition passes and one resumable pass were attempted; no
  successful complete4/4 Alps claim and no continuing downloader/retry loop.
  Existing four Sahara photos are preserved. Manifest is honestly partial.
  Do not retry the whole region indefinitely or fake these missing quadrants.

## Actual Runtime

`env/browser/planet-imagery.mjs` prioritizes resident/permanent children and
publishes them BEFORE waiting for remote children. Missing quadrants are
transparent in the1024sRGB atlas. One underlying loader/upload remains active,
same mask is not uploaded again, and failed windows retain admitted data.
At most two window attempts; second begins with the other missing child.
HUD reports partial coverage rather than claiming complete readiness.

`shaders/webgpu/ray-scene.js` uses alpha as coverage: missing children show the
actual global parent at the SAME geographic coordinate. Linear mip filtering
averages coverage-weighted RGB; divide RGB by alpha before mixing with parent.
This avoids black gaps/dark halos and has no new binding/pipeline/dispatch.
Fully opaque existing atlases keep the previous arithmetic result.

## Validation

- Full Node1576PASS15skip1591total; assembly/build PASS.
- Native all-targets check with native-jolt/Naga24 PASS23.83s; native window
  not relaunched. This is compilation, NOT native photo-consumer parity.
- Actual WebGPU tests/planet-imagery-gpu.html: eight actual permanent source
  color samples0.001695; eight actual Alps2child/2parent samples0.000096;
  eight coverage-weighted mip10 samples0.000996; eight synthetic dateline
  samples0.001851; disable restores parent, errors0. These are numerical color
  errors, not geographic accuracy, whole-frame timing or visible quality proof.
- Historical transport projections retain pinned baselines after isolating the
  independently GPU-tested material block; no broad hash refresh.
- Ordinary local scene at camera46N/9.5E/20km now shows photographic structures
  (including lakes), but remains dark/coarse/pixelated. Screenshot/state under
  docs/evidence/partial-imagery-2026-10-26. Full visual quality/FPS NOT accepted.
  The captured older HUD says unavailable after remote failure; final code
  explicitly includes retained partial coverage in that status. QA cleanMENU.
- npm audit reports pre-existing high transitive brace-expansion1.1.15 and
  fast-uri3.1.3. Their lockfile versions were unchanged; no unrelated audit fix.
  Primary node_modules remained intact after installing local dev dependency.

Cursor imagery-abortable-stages-20261026-v1-921f9373 TIMED OUT240s, only one
draft file, NO tests. Candidate remains ISOLATED and REJECTED, not integrated:
its outer retained operation can finish on a raced decode timeout before the
underlying decode settles, and disposal may close inputs borrowed by compose.
No paid retry. Decode/compose uncooperative-promise lifecycle remains OPEN.

## Delivery And Remaining Gates

Previous runtime31617764221ada7445d2f5980e681cc108a45aa3 is PUBLIC verified by
HTTPS revision/HTML/exactbundles/UI. Actions40377498100 SUCCESS, build121764458714,
deploy121765032514, finished18:26:28Z on fsaint-vps-2. Report in geographic-spawn
evidence. Public GPU/FPS unaccepted. This milestone's new release is separate.

Remaining: missing children/provider robustness/permanent global assets,
actual higher-resolution height/imagery sources, geometric LOD joins, native
runtime photo consumer, foreground performance and all original goal gates.

Runtime8b426f92de78945e73284c0a8595144c76aeaa33 pushed to main/release branch.
UPDATE: delivery now verified PUBLIC. Actions40382952508 SUCCESS, deploy
121784285201 finished19:03:03Z. Exact HTTPS/bundles/UI +sixphotos/globaloverview
assets PASS; public reports in this milestone's evidence. Not publicGPU/FPS.
Actual Actions40382952508/build-push121783707779 observed running on fsaint-vps-2.
Not yet public-delivery acceptance; no deployment retry. Clean local build
app.a1c9055ece.js,character.ea1dd68756.js. Preserve source/QA limits above.
