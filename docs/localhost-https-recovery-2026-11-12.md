# Localhost HTTPS restored without restarting LAN

Read-only Computer Use inspection found the existing Chrome forest tab on
`localhost:4173` displaying ERR_CONNECTION_REFUSED. No tab navigation, reload,
focus change or closure was performed. The existing LAN server18448 continued
to answer trusted HTTPS on192.168.2.80:4173. This is an address-binding failure,
not evidence explaining the reported low game FPS.

`tools/local-loopback-alias.mjs` now supplies a TCP byte relay on127.0.0.1 and::1
to that existing LAN listener. It does not terminate TLS, alter certificates,
disable validation, parse HTTP, expose a public listener, or duplicate geographic
data preparation. Five tests cover opaque bytes, half-close responses, refused
upstream cleanup, invalid/recursive addresses and partial startup cleanup.

One hidden process28764 started with:
`node tools/local-loopback-alias.mjs 192.168.2.80 4173`.
Logs: `.air-agents/localhost-alias-20261112.{stdout,stderr}.log`.
It is a temporary process, not a persistent service. Do not start a second alias
or restart server18448 just to repeat these passed checks. The normal launcher
already enables AIR_LOCALHOST_ALIAS for future server starts; it was not applied
to the old running process. Do not combine both listeners on the same address.

Trusted curl HTTPS checks on both names returned200. Node with system CA trust
downloaded31185bytes from `/ground/` on each name; both SHA256:
`9ea13599f03c1070a0d4b6a1e26c651cb2680a834d681d9316ec4ceffd5d4d84`.
No TLS bypass was used. Browser scene/FPS acceptance remains open because the
user's tab was not reloaded and the current screen was an error document.
