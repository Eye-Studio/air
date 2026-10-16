# Line Light Shadow Control Candidate

Only the control block in lineLightIrradiance changed: respect global shadows
Off in Analytic mode, and skip later blockers only after exact-zero visibility.
Partial multiplication order, lamp projected-width/Lambert1/pi radiometry,
emitter geometry and sample locations remain unchanged. No primary shader file
was copied wholesale across the differing release/primary lighting contracts.

The inverse-source regression reconstructs the prior release function exactly
(generated WGSL SHA256 af4e029f2b83f4107f26c5f2e20ecaaa9e551f86b0b093b6edf286e122483a10,
independently evaluated from the c26892b5 Git blob; raw JS CRLF is not WGSL).
This is source preservation, not an independent GPU/image/performance check.
Primary's Vulkan control probe validates the same admission logic but uses its
different irradiance formula, so it is not release radiometry acceptance.
Browser scene/error/frame-time verification remains required before main/site
publication. Character line visibility remains sampled, not fully continuous.

Candidate verification: full1071PASS/0FAIL/1SKIP, production web buildPASS.
Actual Pro factory capture exports21modules; all pass standalone Naga24.
Captured release DirectLighting's exact function also passes13actual Vulkan
control cases with an independent Lambert-width/pi RGB oracle and exact
visibility-call counts. The bounded external diagnostic uses --controls-only
--control-source <captured-WGSL> --expected-lambert-width; it is not a new game
shader implementation. No release scene image/FPS or browser acceptance follows.

The first scope regression failed on eight full-source projection hashes.
Kept those original hashes and extended their existing inverse projection with
only this independently pinned control change. Reachability/body checks remain
against CURRENT source; the separate inverse-body hash test covers the new
controls and preserves the release radiometry. No production stage was removed.
