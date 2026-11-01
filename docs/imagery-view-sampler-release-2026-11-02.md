# Imagery IO Sampler Release Gate

## Isolated Tree

Release branch codex/imagery-view-release-20261102 starts from main4ed35cc7.
29f0e4e9 cherry-picks ONLY runtime samplerbe2cdf66; a knowledge-map conflict
was resolved by keeping the sampler entry and excluding research-only entries.
Runtime changes versus main: engine/world.js and env/browser/app.js ONLY.
No RHI, shaders, Rust, GPU resource contracts, data assets or scene changes.

The workbench be2cdf66 build completed117.7s. Its runtime sources exactly match
this release tree; the only extra shader-side source is an unused tools-only
terrain-mask-prefix.mjs, not imported by an ordinary bundle. Build metadata was
dirty because handoff documentation changed, so this is not called a clean
release build. Existing SHA-verified BMNG pyramid reused.

## Checks

Release full2856checks:2805PASS51skip0fail67.823s. Initial run failed two tests
because this new checkout lacked generated BMNG manifest and pinned Jolt package;
reused reviewed local immutable inputs/dependencies through explicit directory
junctions, then reran the full suite. Remaining skips are environment/capability
gates, not turned into passes.45focused world/host/BMNG/real-Jolt checks also pass.
Pro-pass assembly succeeded; this is not shader compilation or GPU execution.

Candidate focused22sampler tests and full2966PASS26skip are separately documented
in imagery-view-sampler-2026-11-02.md. Do not sum these counts or claim an FPS win.

## Actual Browser And Delivery

Same Chrome3/tab1570325110; previous public Earth retired to menu before testing.
Existing trusted HTTPS4173 server, no new server/window/tab. A private HTML route
references the exact built app.de246f7a5d.js +character.3a4ffd4548.js; ordinary
root/ground HTML and existing hashed bundles are unchanged. First staging load
failed because the module bundle had not been copied; copied the missing exact
hashed file before reloading that failed operation. This was not a sampler bug.

Local fixed planet-shadows QA requested full warmup (unlike ordinary progressive
boot). It eventually completed after the recorded reflection stage exceeded
362.7s; screenshots retain ready atmospheric/reflection transport, real Jolt
contact and four prepared photo layers. Then retired to menu. Ordinary candidate
also reached full ready/three photo layers; real Free-view toggle exercised.
FOV buttons were exercised, but a click alone is not proof of projection change
for hold controls; precise invalidation remains separately covered by unit tests.

CI41353721447 SUCCESS, completed2026-11-01T21:51:13Z. Exact HTTPS runtime
edc4e078f8a1314246f7af6c71ac0213d90d4b80 verified, built21:49:37.372Z:
app.1ebff72930.js, character.3a4ffd4548.js, styles.be87a848e6.css; landing and
declared UI asset hashes checked. Public revision/HTML/bundle proof is not GPU
proof. Same-tab public Earth then executed: Jolt terrain/point field, atmosphere,
reflections ready, three prepared photo layers. No new console errors after
public load, two existing FBX warnings. Returned public menu; no live GPU scene.

Readiness is NOT final image-quality acceptance: public-ready.png still shows
temporal ghosting. Delayed glass remains explicitly pending visible-surface
demand.1Hz scheduling/unlocked clocks and different poses/modes are NOT a causal
FPS or whole-frame gain. A sanctioned browser-target native click briefly
produced~17.65ms RAF in local Free mode; character was absent there, so do not
compare it with actor mode or claim this fixed throttling/performance universally.

This release accepts ONLY the bounded CPU IO scheduler: ETOPO component work
67.667->9.83925ms and9000->900query calls, fresh outputs exact. Full renderer/FPS,
long shader compilation, temporal artifacts and native parity remain open.
Raw CI, HTTPS, DOM, console and images live beside the test logs. Docs-only
follow-up does not request another deployment; runtime remains edc4e078.
