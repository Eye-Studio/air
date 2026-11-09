# Optional reconstructed indirect in the game

## Shared Policy And Browser Wiring

The browser settings expose `indirectTechnique`, with `exact` still selected by
default and `reconstructed` explicitly experimental. The registry persists the
selection, and both Russian and English explain its scope. Ray remains the
default solver. Selecting this control does not itself start GPU work.

`env/browser/app.js` passes the choice and an Earth-only scene qualification
in the game frame. `env/browser/presenter.js` qualifies only a real mono,
non-comparison, centered full-size view with coverage phase zero and no staged
optical frame. AA and other settings are not silently changed for eligibility.

`rhi/indirect-technique-demand.mjs` owns one bounded preparation job, latched
failures, CPU intent and real-frame publication. No retries are automatic.
`rhi/webgpu.js` additionally checks core readiness, clear/dry/non-orbital source
capability and pinned source bank/body radius, actual indirect demand, and GPU
extent limits. It prepares canonical indirect before the reconstructed owner.
Standard rendering continues during preparation. Every actual switch resets
temporal blending, motion history and exposure at the real-frame boundary,
after final cloud-bank selection and before encoder/view writes.

Generated frames preserve the previous real-view eligibility while observing
user ON/OFF intent; absent generated-frame views cannot spuriously force the
next real frame. Preparation completion never publishes a route on its own.
Scene teardown closes/drains the controller alongside compiler jobs before
destroying borrowed GPU resources. Native does not implement this control.

The pure `engine/render/indirect-reconstruction-extent.mjs` gate checks texture,
coverage-buffer and six-storage-texture limits, then the actual full exact-fill
tile planner. It caches the last extent; unchanged frames do not rebuild tile
metadata. Admission uses the **upcoming** frame dimensions, matching
`targets.beginFrame`, not stale target state. For example 8K exceeds the4096tile
limit and retains canonical rendering; resizing back reuses the prepared owner.

UI status uses actual reconstructed runtime state, not requested intent or an
unrelated exact/field owner. Preparation/error/unsupported/active states remain
distinct. A failure while a reconstructed route is still active is explicitly
displayed as active-with-error, not falsely described as standard rendering.

## Checks And Review

Focused53PASS covers the actual RHI block, controller, extent policy, settings,
status updater and historical-source authentication. Cases include default and
menu no-preparation, one job, late completion after OFF, generated-frame cadence,
ON/OFF history reset, unqualified views and upcoming resize fallback/recovery.
Actual disposal VM tests also delay technique preparation independently of
compiler completion and prove that borrowed resources remain alive.

Independent Codex specialist Bohr implemented the disjoint controller/extent
policy and reviewed integration. Review caught generated-frame invalidation,
manual-owner/UI error confusion, missing extent admission and stale-size order;
all have dedicated fixes/tests. Cursor was not retried while its executor
breaker remains closed. No worker assignment or cost savings are fabricated.

The first full test run exposed missing new lexical bindings in extracted VM
fixtures, a missing extracted status function and the expected drift-rejection
error label. Fixtures now include the real new owner/status seam; existing
assertions were preserved. Historical source restoration reverses only the
reviewed host additions and proves the same old whole-file hash; old GPU
receipts were not repinned. A subsequent pre-extent run33793 passed5923tests/
5884pass/39skip/0fail128.824s. It is not the final extent qualification receipt.

Final full Node77348 exited0:5933tests/5894pass/39skip/0fail124.327s, after all
production corrections. Final focused53PASS also covers historical drift
rejection and active/error UI. Assembly passes. Offline gl-native Cargo71324
exited0/14.94s with existing59warnings, after the full Node run (no generator
race). The worker's final scoped review found no further issues and is closed.
Canonical skills were refreshed with `tools/install-project-skills.ps1 -Update`.

Final web build16438 exited0/142.2s: `app.b15967e068.js`,
`character.4dbf407fdb.js`, `styles.be87a848e6.css`, dirty57d87956f local dist.
This is not a verified LAN/public receipt. Earlier build91074 (206.9s,
app.23843f4d7f.js/character.4c2417f1f7.js) preceded extent fixes and is superseded.
All listed Node/build/Cargo sessions are terminal; no worker remains active.

## Open Acceptance

No new ordinary-browser image/console/FPS verification is available: Browser
Use is absent, and prior URL restrictions were not bypassed. This checkpoint
does not qualify full-scene temporal reconstruction quality, moving lights,
first-use hitch, native parity or production default activation. Prior isolated
GPU savings in `reconstructed-indirect-host-motion-2026-11-09.md` are not new
game FPS evidence. Do not deploy or promote this as a fully accepted default.
The full objective in `platform-parity-goal.md` remains active and unchanged.
