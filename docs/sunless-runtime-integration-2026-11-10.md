# Shared Zero-Source Atmosphere Runtime

The ordinary browser/native shader provider now applies one shared
`shaders/webgpu/sunless-atmosphere.mjs` policy after stellar/RGB assembly.
Zero solar radiometric power skips solar subrays inside scalar atmosphere
integrals without suppressing view extinction. Nonzero power retains the
canonical query/scatter math. Camera and point-origin integrals are supported;
cooperative kernels and prepared-query producers are unchanged. No new
resources, bindings, pass, setting or platform-specific equations.

Browser modules, native assembler and tests explicitly register the same policy.
Missing selector/policy and repeated application fail closed. Historical RGB
GPU archives keep their original source generators and immutable hashes.

Research qualification on real v3/fused terrain at512x320, same-device paired
frozen cores: zero source resident14.778368->12.124160ms and
relief-only14.090240->11.599872ms (17.96/17.67%). Enabled-source comparison
passes fixed median/P90 nonregression gates.224fullbuffer comparisons are exact.
This is not ordinary game FPS or a daytime performance fix.

All12 selected ordinary generated modules match the previously GPU-executed
candidate bytes exactly. The research branch retains raw sources/readbacks/
timestamps and its independent verifier, not a new GPU run. Complete test,
native build and publication outcomes must be recorded before delivery claims.

Original-user-image, macOS/Metal/native-window and complete goal acceptance
remain open. No existing browser tabs or settings were modified.

Selected full suite10954:3543tests/3498PASS/45skip/0fail in72.403s.
Standalone validator fixtures account for three skips beyond the research tree;
native Cargo check39839 separately PASSED in12.80s with58existing warnings and
validates active generated WGSL. Neither is a native-window or Metal GPU test.
Runtime3eefe06a578e70b15e7811a69110550a15d56258 built clean in117.4s,
app.bc854a2539.js/character.dbd544c90c.js/styles.be87a848e6.css. Existing LAN4173
trusted HTTPS verifies the exact revision, pages, five bundles and four UI assets.
Deploy42887288803 completed SUCCESS; independent public trusted HTTPS checks
pass for3eefe06a5 and app.e960423b97.js, with the same character/styles. Receipts
are in `docs/evidence/sunless-runtime-integration-20261110/`. Do not rebuild,
redeploy or send extra Telegram/network test messages for this successful release.
