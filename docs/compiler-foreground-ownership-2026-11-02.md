# Compiler Foreground Ownership Across Source Publication

## Bug And Fix

Browser rhi/webgpu-pro-pipelines.js previously retained active compile/family
promises as foreground blockers, but reclassified leaves dynamically when a
different cached terrain source bank became active. A queued retained leaf could
become background, blocked by its OWN promise/family. A later child of a retained
family could similarly inherit the obsolete bank without inheriting its priority.
This is a scheduler dependency cycle, not evidence of a driver compiler hang.

Capture foreground ownership at request time; pass it through transport-family
children and prevent those leaves from demoting themselves. A per-bank Map
owns shared attempt tokens with foreground flags and parent links. Promoting an
ALREADY queued shared family also promotes its currently awaited child through
that live lineage, not only children created later. Shared attempts re-enter
tracking and notify the queue. The iterative lineage walk guards cycles; settled
attempts clear priority only if both promise and token identity still match.
Originally inactive
jobs remain background until their existing gate opens or they become current.
Aerial producer jobs remain background. Stop/abort/lazy-transmission gates are
unchanged. No shader equations, pass counts, bindings, assets, scene settings or
native source changes are included in the isolated fix.

## Evidence And Limits

Independent Leibniz added five regressions in tests/compiler-admission.test.mjs.
They exercise the real production queue with policy expressions extracted from
the actual source. The old-policy counterfactual stays queued under its own
held gate, then stops cleanly without timing out. Captured/inherited ownership,
inactive-job gating, Aerial exclusion and actual child-option propagation pass.
Initial focused14PASS/zero skips; coordinator added shared-job promotion and
actual tracked-settlement/replacement regressions:16PASS/zero skips. Independent
Rawls found the shared-family/already-queued-child gap in that Set-based draft;
the final token version has18PASS/zero skips, including its exact counterexample
and cyclic/shared/deep lineage. That earlier draft was NOT published to main.
No paid Cursor retry (existing executor breaker).

This proves the modeled ownership cycle and new scheduling policy, not that
every reported browser stall had this cause, cold NVIDIA compilation is now
fast, Earth FPS is fixed, or native platforms implement this browser scheduler.
Clean release/full-suite/build/delivery evidence must be recorded separately.

## Isolated Release Checks

Final runtime source checkpoint19a533499502555002ff75b5239c513f741328f9:
full Node suite2874 total,2843PASS,31skip,0fail (86.920s); browser build
PASS149.9s; assembly check PASS. Raw logs and local-menu.jpg are in
docs/evidence/compiler-foreground-release-2026-11-02/.
The local HTTPS menu loaded app.195f1fd69c.js with unchanged character and CSS
bundles and no console errors. This was menu-only verification, not a game
startup, GPU-frame-time or NVIDIA cold-compilation acceptance.
Source scope against mainb5c791c7: only rhi/webgpu-pro-pipelines.js changes
runtime behavior. Tests, skills and this receipt accompany it. Publication
and public HTTPS revision remain separate pending gates.

## Local Ordinary Scene Smoke

Using the SAME Chrome tab and isolated app.195f1fd69c.js, entered Earth through
the menu. DOM reached atmosphere=ready and reflections=ready/idle/idle with
active GLO-30/ETOPO terrain and WorldCover imagery. Console errors were empty.
Returned through the actual Menu button; scene menu appeared and console
errors remained empty. Screenshot local-earth.jpg records the camera close to
scene geometry, not a final scene-quality approval. HUD1FPS in this background
automated view is NOT a useful foreground FPS measurement. No new tab/server.
Main8570b3d6 triggered deploy41377241734; its frontend build succeeded, delivery
still pending at this observation. Do not infer delivery from that build alone.

## Public Delivery

Deploy41377241734 build-push and deploy jobs both SUCCESS. Trusted HTTPS
tools/verify-web-release.mjs accepted exact runtime revision
8570b3d675a18041a5f7aa1c0543e6919ea1d9d4, its HTML/bundles and declared UI assets.
Public app.35bceb4baf.js differs from the locally built app because release
metadata differs; character.3a4ffd4548.js and styles.be87a848e6.css remain unchanged.
SAME Chrome tab loaded public /ground/ scene menu with these exact DOM script
references and console errors[]. public-menu.jpg is the delivery screenshot.
No public scene FPS, universal stall fix or cold-driver compilation claim.
