# Browser QA endpoint and diagnostics

Browser inventory returned `Local browser access is unavailable for this chat`.
Chrome window exists, but no tab access was provided. No existing tab was
changed or new tab opened. This is not a live browser-GPU acceptance result.

One separate source HTTPS server was started on loopback4196, PID20924,
exec session77984. Root dist and4173 were not modified or restarted. It uses
the existing trusted Air LAN certificate (valid through2027-10-30), without
changing trust/security settings. Source URL on this PC:
https://localhost:4196/?scene=rocket&framePerf=1&solarHistory=1

Validated HTTP200 and exact current source text for index.html, app.js,
presenter.js, modules.mjs, solar-history-session.mjs, webgpu.js and local policy.
Requests used ordinary Windows TLS validation; no bypass. TCP probe succeeds on
IPv4 loopback (the IPv6 localhost probe is not bound). CIM TCP-listener query
returned no row despite live process/session and successful HTTPS; do not treat
that single query as proof of process termination or restart the working server.

This serves live source, NOT an immutable release bundle or production build.
Existing source import-map CDN requirements remain. On-demand geography roots
point to existing permanent assets. No browser assets/GPU pipelines were loaded
by this HTTP verification, and no visual/FPS claim follows from HTTP success.

## Read-only Trial Diagnostics

Managed submission now exposes immutable counters: committed/reused/resets/
discarded. Successful committed counters update only after owner completion and
validation; invalid submissions do not increment them. Token flags are captured
at encode so later caller mutation cannot alter diagnostics. These counters are
observations only, never inputs to rendering/history eligibility.

RHI getAtmosphereSolarHistoryCounters returns them, or null before managed
submission exists. In the explicit local trial, app exposes
window.__airSolarHistoryTrialQA.getStatus(): session, submission and counters.
The getter captures its own renderer/session, and scoped menu teardown removes
the global. No GPU action is triggered by reading it.

18focused submission/resource/diagnostic host tests pass, including deferred
completion, rejected validation, discard, captured flags and renderer binding.
No new actual GPU run qualifies these diagnostic additions. Next inspect actual
browser trial reuse/FPS/errors and exit/resize behavior when access is available.
