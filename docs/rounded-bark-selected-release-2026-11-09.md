# Rounded Forest And Night Lighting Delivery

Runtime `4e9fcb9af3db569bcfa200b5b9e8321da08a392f` is published.
Deploy42650558775 succeeded: build129275433639, deploy129277641201.
Public trusted HTTPS manifest, HTML, bundle hashes and UI assets verify against
the exact revision. The served bark PNG also matches the repository SHA256.
Receipts in the coordinator workspace:
`.air-agents/rounded-bark-public-verification-20261109.json` and
`.air-agents/rounded-bark-public-atlas-20261109.json`.

The isolated release passed3309Node tests/40skip/0fail; clean local build151.1s.
Local HTTPS4173 serves the same runtime revision with independently verified
bundle hashes (`rounded-bark-local-verification-20261109.json`). Obfuscation
can produce different local/public app hashes; each is verified separately.

Includes smooth indexed8-sided trunks, repeating bark PNG, unchanged colliders,
and removal of fixed character world ambient and albedo emission floors.
Implementation/evidence/limits: `rounded-bark-and-night-light-2026-11-09.md`.
Native upload/decode follow-up remains on the research branch, not this release.

NOT accepted here: ordinary browser image/console/FPS, per-fragment character
tree-shadow reception, Sun-to-surface local fog extinction, occluded sky/fog
irradiance or full native parity. These are separate work, not implied by CI.
Do not repeat this successful deployment or Telegram/network-test messages.
