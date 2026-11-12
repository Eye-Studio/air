# Local HTTPS Loopback Listener

Read-only Computer Use observation of the existing Chrome window found
ERR_CONNECTION_REFUSED on localhost:4173. No tabs were activated/reloaded/closed.
Authoritative process inspection shows existing Node18448 serves root dist on
192.168.2.80:4173 only. Trusted HTTPS LAN HEAD and /build-info.json return200;
localhost connection is refused. This was a binding mismatch, not an expired
certificate (current certificate valid2026-10-30..2027-10-30 with localhost SAN).

`start-web-https.ps1` now enables AIR_LOCALHOST_ALIAS and restores the previous
environment on exit. `static-server.mjs` optionally listens on configured host
AND127.0.0.1 in the SAME process, sharing one handler/permanent-data-job owner.
No wildcard bind, protection changes or duplicate geographic preparation.
One isolated integration test verifies both loopback interfaces return the same
file and destroys its owned child/temp fixture. HTTPS dual-bind itself has not
been applied to the running server or independently runtime-qualified.

Attempt to restart the verified owned server was rejected by execution policy
before execution. Do not evade this restriction with alternate kill mechanisms.
Existing18448 still runs unchanged; LAN remains200,localhost remainsunavailable.
The next permitted normal HTTPS startup applies the alias. Browser tabs untouched.

Current local dist is a dirty build d70e9c968bf00e3267d849f60dcf9c8870e18500,
app.4f4ba69ded.js/character.4dc695346c.js, built2026-11-11T17:44Z. It is NOT the
previously recorded public release. Neither dist nor other agents' assets were
overwritten/rebuilt. Visual/frame acceptance and public deployment unchanged.
