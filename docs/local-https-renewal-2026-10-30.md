# Local HTTPS Certificate Renewal

## Current Verified Trust

After explicit human approval, exact leaf thumbprint
C66E9D05FE42C461E5ABC7B52586581D2FDC2BCF was added to CurrentUser/Root only.
Windows chain validation returns true. Existing Chrome tab then reloaded the
normal https://localhost:4173/ground/ menu successfully without any warning
bypass. Evidence: docs/evidence/local-https-2026-10-30/ (trust JSON, AX, image,
console). Mac trust remains separate and unverified. Do NOT request Windows
approval or reimport the same certificate again based on the historical notes.

## Incident And Renewal Before Trust

After a desktop tool reconnect, former HTTPS4173 process32508 and execution
handle76776 were absent and port4173 had no listener. Cause of that process
exit is unknown. Separately, restart correctly refused the old expired leaf:
CN=Air LAN192.168.2.80, validity ended2026-10-30 02:34:02 Moscow. Expiration
does not itself prove why the old process exited. Do not disable TLS checks.

The startup diagnostic referenced tools/create-lan-certificate.ps1, but this
file was missing. It now exists and has actual execution tests.

New leaf generated at02:52:14Moscow, expires2027-10-30 02:52:14Moscow, same
SANs exactly: IP192.168.2.80 +DNSlocalhost. CA=false, serverAuth EKU only.
SHA256 fingerprint:
19:8F:55:61:45:A5:96:7A:F6:4E:87:69:3C:11:B3:74:0D:58:A9:4E:A8:33:85:9E:6C:4A:95:B6:45:02:BF:16.

Existing .cer/.pfx backed up in the same LOCALAPPDATA/Air/tls directory; private
key/certificate files are NOT committed or uploaded. Windows trust has NOT been
changed; explicit user approval was requested. Existing Mac trust for the old
self-signed leaf also does not automatically trust this replacement.

Sole new HTTPS listener started using `./tools/start-web-https.ps1 -Address '0.0.0.0'`,
same4173 and same provider paths, execution handle24361. Node request with this
specific leaf as per-request trust validates hostname+chain (authorized=true),
returns200 and d2145d7c build revision. This is not a Chrome/Mac trust claim.
No browser security interstitial was bypassed and no HTTP fallback enabled.

## Generator Contract

Run from PowerShell7: ./tools/create-lan-certificate.ps1. Default output is
$env:LOCALAPPDATA/Air/tls. Defaults to365days, bounded1..365. Existing valid
certificate is not silently replaced; expired files are copied to timestamped
backups. A changed address should use an intentionally separate TlsDirectory,
not overwrite an already trusted valid leaf implicitly.

Uses ephemeral software RSA2048 +SHA256 CertificateRequest, non-CA constraints,
digitalSignature/keyEncipherment and serverAuth, exact LAN IP plus localhost.
No import to personal/root/system stores, no automatic trust or security flags.
PFX follows the existing Node dev-server contract (empty passphrase in the
user-local directory); protect it as a private key and do not distribute it.
Only the public .cer may be provided to a client for an explicit trust decision.

An initial New-SelfSignedCertificate enrollment call did not finish and exposed
no confirmation UI. Its owned session30640 was cancelled and returned exit1
before switching implementations. No concurrent certificate writer remains.
The .NET generator then completed immediately. Do not repeat that enrollment
path or launch another server while24361/4173 is still live.

## Verification And Limits

node --test tests/lan-certificate-policy.test.mjs:3PASS. Actual PowerShell7 test
creates a fresh one-day leaf in an isolated temp directory, verifies exact SAN,
CA=false/EKU, parses PFX through Node TLS and verifies a second invocation fails
without changing valid files. Static policy checks preserve startup expiration
refusal and forbid automatic trust/validation bypass. Temporary cleanup is
explicitly scope checked.

At initial renewal, OS trust and browser access were pending; Windows/Chrome
have since been verified above after approval. Mac access remains unverified.
The local server being alive is not proof of client trust.
Do not automatically import this leaf or click through certificate warnings.
