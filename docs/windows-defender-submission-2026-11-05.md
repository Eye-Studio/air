# Microsoft File Submission: Authorized, Awaiting Sign-In

User explicitly authorized sending only the previously detected EXE to Microsoft
Security Intelligence on2026-11-05. No quarantine restoration, allowlist or
security-setting change was authorized or performed. No file has been sent yet.

Exact authorized SHA-256:
`15cbf88f09c605f27182b7902662be88ae3042108e673b7c3c80b333a09e6ae3`.
Read-only Get-FileHash verified the existing original compiled file at
`C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/x86_64-pc-windows-msvc/release/gl-native.exe`.
It is byte-identical to the quarantined staging GROUND.exe, not a rebuilt or
renamed replacement. It has not been launched or copied out to bypass Defender.

Opened [Microsoft's official submission portal](https://www.microsoft.com/en-us/wdsi/filesubmission)
in the in-app browser because the game Chrome debugger remains unattached.
Selected Software developer / Continue; Microsoft redirected to its normal
login.microsoftonline.com sign-in. No signed-in identity is available there.
User was asked asynchronously to complete sign-in themselves; no password/code
was requested in chat. IAB tab1 is marked for handoff. Do not create another
submission or claim a submitted case until upload + final confirmation produce
an actual submission ID. If Microsoft presents binding terms, obtain the needed
action-time confirmation instead of accepting them silently.

On continuation, reuse that tab, inspect actual state, reverify the exact hash
before selecting the one file. Upload only that EXE, not the package/source,
machine logs or credentials. Existing detection is Trojan:Win32/Bearfoos.A!ml;
describe a suspected false positive on our Rust/wgpu game, not a proven clean
verdict. Preserve Microsoft's actual result and case reference when available.
