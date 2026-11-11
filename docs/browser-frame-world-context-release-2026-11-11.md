# Browser Workload Diagnostics Delivery

## Scope

Main revision `5106335393f5ea683674e438858776e398e2667c` delivers the
opt-in diagnostics described in `browser-frame-world-context-2026-11-11.md`.
It does not change rendering algorithms or resolve the reported Rocket 3 FPS.
Experimental relief shaders on the research branch were not promoted.

## Verification

- Deploy run `42941291845` completed successfully.
- Independent public HTTPS and LAN HTTPS receipts confirm the exact revision,
  six bundle references and required UI assets. Thirteen verified files were
  mirrored to local `dist`, immutable dependencies before HTML and build identity.
- LAN verification required Node's `--use-system-ca` to use existing Windows
  trust. The first stock-Node attempt rejected the local certificate after
  public verification and copying. TLS verification was never disabled; the
  already completed copy and deployment were not repeated.
- Focused tests: 51 passed. Selected full suite: 3,608 total, 3,551 passed,
  57 environment-dependent skips, zero failures, 56.710 seconds.
- The first full suite exposed two extracted-host fixture failures. Explicit
  disabled profiling context fixed those fixtures without changing geographic
  assertions. That failed run is preserved alongside the final passing run.
- Selected build passed in 151.5 seconds. Its local dirty marker came from
  three generated untracked logs, subsequently moved to this evidence folder.
  Delivery used independently verified clean CI/public artifacts, not that build.

Evidence: `evidence/browser-frame-world-context-release-20261111/` contains
delivery receipts, copied-file hashes, deploy status and compressed build/test
logs with their integrity manifest.

## Open Acceptance

No Browser Use connection was available. User tabs were not modified, closed,
or navigated, and no ordinary-browser FPS or visual acceptance is claimed.
CPU host observations are not GPU packet readback. The next investigation must
capture actual Rocket workload dimensions/cohort/settings and measured CPU/GPU
costs. Frozen replay timings alone do not explain a reported 3 FPS browser frame.
