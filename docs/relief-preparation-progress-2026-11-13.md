# Relief preparation progress

Implemented in `rhi/webgpu-pro-pipelines.js` and
`env/browser/progressive-core-status.mjs`.

Each requested leaf pipeline records queued, preparing, ready, error or
cancelled state. Immutable snapshots retain queue and preparation wall times
after completion. These times include host scheduling and pipeline preparation;
they are not GPU frame time or isolated driver compiler time.

The compact browser label continues reporting source-bank preparation after the
initial core is ready. It names the current leaf, localizes English/Russian,
and distinguishes prepared-but-unpublished work from an active source bank.
Source snapshots are polled at most once per 200 ms through existing updates;
abort removes the label and prevents late reads. No timers, shader changes or
compiler ordering changes are introduced.

Validation: 27 bank/status tests pass in the research and selected release
checkouts. Explicit cancellation is tested on an optional active-bank leaf so
the test does not accidentally inspect the fallback bank after lease release.
Browser visual acceptance and publication remain unverified. Native UI parity
is not established by these browser-only changes. No FPS improvement is claimed.

Follow-up validation: 28 additional compiler-admission/status/lease tests pass.
Cursor job relief-progress-docs-20261113-6eef41f2 completed in 53.31 seconds,
changing only the allowed manual. The coordinator integrated a shorter version.

Selected checkout build preparation installed 181 locked npm packages with
scripts disabled. Existing local physics JS/WASM artifacts were copied only to
the selected checkout; tracked physics sources match the release baseline, but
this is not a reproducible fresh WASM build. Docker builds WASM from source.
The next build gate reports missing terrain tiles-60s/manifest.json. Do not
weaken asset validation or claim packaging success. A mistakenly root-targeted
build was stopped during preflight; root dist/build-info.json retains its
2026-11-11 timestamp. The selected build also stopped before dist replacement.

Selected ETOPO pack now contains all 2592 SHA-verified tiles (945686016 bytes).
Next build gate: missing NASA BMNG tiles/manifest.json. Isolated public manual
build succeeds with 12 sections and 26 source references; six manual tests pass.
No complete frontend bundle or public deployment is established.

Packaging follow-up: selected BMNG copy SHA verification passed for all 32768
tiles, 677237400 bytes, pinned manifest 6a3081af4b4dfaac248a42dc119ed5d21fbd15d890da7396309e3a34d393800f.
The existing level pyramid was also SHA-verified and reused. Selected frontend
build completed in 100.9 seconds with app.7ce47b7ecf.js and
character.3ab67b6d17.js; provenance is baseline 1d1ac05e plus local telemetry
changes. This supersedes the missing-input packaging barrier above, not the
browser visual or performance gates. Selected 33 bank/status/manual tests pass.
