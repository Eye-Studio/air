# Telegram Delivery Through NL

## Confirmed Incident And Recovery (2026-10-04)

Runner fsaint-vps-2 on freefaint.ru marked Telegram TCP traffic into table51820,
whose default route was kz0. The last KZ handshake was about23hours old;
direct HTTPS requests and deployment sendMessage timed out. Optional
notification steps remained green/best-effort and produced no message_id.
This did not mean the game deployment failed.

nl.freefaint.ru resolved to103.118.208.23: SSH greeted but key exchange stalled.
The existing awg-udp-relay primary endpoint103.112.68.154 was reachable and
served Telegram HTTPS. The relay is UDP, not an HTTP/SOCKS proxy. Its existing
configuration, default routes and other VPN users were not changed.

## Isolated Route

On freefaint.ru, air-telegram-proxy.service opens SSH dynamic forwarding at
127.0.0.1:1088 to103.112.68.154. The server host key is pinned in
/etc/air-telegram/known_hosts; its verified Ed25519 fingerprint is
SHA256:/WFecPrpXE9pR6dtK/Bra+C6lIIujMnj+aqCLuwBxGw.
The dedicated private key stays in /etc/air-telegram/id_ed25519, mode600,
directory700. It is never in this repository, Actions inputs or logs.

The NL authorized key has restrict,port-forwarding,
permitopen="api.telegram.org:443",command="/bin/false". No shell, PTY,
agent forwarding or arbitrary destination is permitted. Existing keys remain.
The service starts at boot, retries after10seconds and uses SSH keepalives.
No global proxy variables are set. Only the seven deployment notification
curl calls explicitly select socks5h://127.0.0.1:1088; Docker, Git and public
HTTPS release verification do not use this restricted proxy.

## Evidence And Operations

.github/workflows/runner-network.yml supports proxy-setup (idempotent host
service/key preparation) and proxy-test (TLS plus an actual bot message).
The latter validates JSON ok and message_id, not curl exit status alone.
Verified2026-10-04 20:33:45UTC:
Telegram sendMessage accepted message_id539 after trusted TLS through NL.
This diagnostic was not a game deployment.

Deployment integration verified in run37232786565: build-start card,
deploy-start update and deployed update all succeeded without curl errors
or empty message_id. Public HTTPS manifest/HTML/bundle verification passed
for dc0b0fd97f5e5d871730e970303d441a091889a5, built20:38:04.487UTC,
app.2418637940.js. This republishes existing gameplay, not the unintegrated
water candidates. Temporary hop removal run37232636619 succeeded;
local ephemeral keys/tunnels were also removed/stopped. Eight targeted
notification/provenance regression tests pass. Graphics were not changed
or visually revalidated as part of this network incident.

The temporary air-nl-hop-20261004 root key used for installation permits only
NL SSH forwarding and expires after one hour. Remove it with hop_action=remove;
never keep it as the production tunnel key. OpenSSH8.9 expiry-time requires
server-local timestamp without a UTC Z suffix.

Reproduce regression checks:
node --test tests/deployment-notifications.test.mjs
Then dispatch proxy-test on the self-hosted runner. A source regex test does
not establish network health. Deployment notifications remain bounded and
continue-on-error; real Docker and public HTTPS gates remain blocking.
If the tunnel fails, notification steps fail visibly without blocking release.
The game feature parity and unpublished water milestone gates remain separate.
