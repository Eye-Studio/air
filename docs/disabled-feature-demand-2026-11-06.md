# Disabled Feature CPU Work

## Scope

Two exact host-side demand fixes, not a new rendering approximation:

- `env/browser/app.js`: autofocus sphere/box/body intersections run only while
  automatic focus is selected. Character visibility, animation UI synchronization
  and the forward basis (also used by exposure) remain outside the guard.
  Manual focus minimum, automatic fallback, nearest hit, sphere cap, hidden-player
  exclusion and exponential transition are unchanged.
- `rhi/webgpu-scene-buffers.js`: the initialized disabled water packet is retained
  while water is absent. Null/undefined/empty-array states neither repack nor
  write it. A present-to-absent transition clears once. Every present descriptor
  still packs/uploads, including disabled descriptors and repeated object identity;
  mutations/rebasing are not suppressed. State changes only after a successful
  synchronous write. Invalid non-array inputs still reach producer validation.

The shader source, scene content, material/optics values and quality settings
are unchanged. These operations affect both dry Earth and Lab; they are not
evidence explaining the Earth-specific GPU bottleneck. The earlier ordinary
view attribution still identifies secondary transport as expensive. NVIDIA
hardware profiling still awaits confirmation that counter access is enabled.

## Verification

`tests/manual-focus-demand.test.mjs` executes the actual focus block: three
tests cover zero manual queries, preserved visibility, sphere cap/hidden player,
boxes/body, re-enable smoothing, fallback and minimum distance.

`tests/absent-water-upload.test.mjs` executes the real scene-buffer owner and
water packer: seven tests cover 720 absent updates, activation/removal/reentry,
present mutations and origins, disabled descriptors, write failures, invalid
inputs and independent owners. Initial absence has one initialization write,
not 721 writes. Existing character packing tests now assert exact buffer-write
sequences rather than stale totals that included the removed water write.

Final full Node suite: 3080 tests, 3030 passed, 50 skipped, zero failures,
75.121 seconds. Eight previously skipped data checks ran after the existing
ETOPO/BMNG generated packs were connected through the build's explicitly
allowed local junctions; no geodata or tracked source in that store was changed.
The first full run's stale write-count failure was retained and corrected;
it is not presented as a passing run.

One bounded Codex worker audited both leads and implemented water/tests;
coordinator implemented focus and integrated. Worker closed. Cursor provider
breaker remains, no paid retry. No shader compilation, GPU image or FPS
acceptance follows from the CPU mocks. Browser Use remains unavailable here;
no URL-policy bypass or security/counter change was attempted.

Production build passed in 143.5 seconds: app.8ea9cf25a9.js,
character.cff0dc78bd.js, styles.be87a848e6.css. This local artifact correctly
reports dirty eeacda142 because source edits had not yet been committed.
Initial build attempts stopped for missing generated inputs: the ETOPO/BMNG
packs were connected through already-allowed junctions; missing physics WASM
outputs were copied from the existing checkout after confirming no source
difference under physics_wasm. No fake placeholders or integrity-check bypass.
The brief interrupted ETOPO partial download was removed. Deployment results
must be read from the subsequent release receipt; a local build is not
publication or visual/performance evidence.

## Published Checkpoint

Runtime 73647daddf3ff392ffb27ddf5d360077168f678e deployed successfully in run
42123019028. Disk guard passed without cleanup/retry. Independent trusted HTTPS
verification confirmed exact revision, landing/game references, all five bundle
contents and four UI assets; app.99874a8485.js is the actual public build.
Receipt: `docs/evidence/disabled-feature-demand-release-20261106.json`.
No browser GPU image or frame-time acceptance is implied by this delivery.
