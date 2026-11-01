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

## Browser Gate In Progress

Same Chrome3/tab1570325110; previous public Earth retired to menu before testing.
Existing trusted HTTPS4173 server, no new server/window/tab. A private HTML route
references the exact built app.de246f7a5d.js +character.3a4ffd4548.js; ordinary
root/ground HTML and existing hashed bundles are unchanged. First staging load
failed because the module bundle had not been copied; copied the missing exact
hashed file before reloading that failed operation. This was not a sampler bug.

Local fixed planet-shadows QA requests full pipeline warmup (unlike ordinary
progressive boot). Core passes finished; reflection warmup is still pending at
the last observation. No complete scene/camera/imagery or public performance
acceptance yet. Preserve the same live operation rather than restarting it.
Current public runtime remains dc851dcf before publication. This release accepts
only the bounded CPU IO scheduler: actual ETOPO component work67.667->9.83925ms
and9000->900query calls with all fresh outputs exact. A full renderer/FPS fix is
NOT claimed, and the existing unrelated slow full-QA compiler is not bypassed.
Public CI/build identity and menu delivery must be verified after publication.
