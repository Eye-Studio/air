# Selected Regional GPU And Release

## Actual Selected GPU

Runtime candidate `f126b378269d5710c571cf94d0cfb5f353c4f0d5` in the selected
clean-main checkout retains its older box-normal code. The shared GPU runner
now accepts an explicit source checkout and expected full revision. Shader
generation and all three consumed RHI hosts come from that checkout; the
existing Earth fixture remains shared. Explicit roots reject tracked changes
and untracked/ignored inputs in consumed code directories, but allow QA logs.

The first selected full-versus-regional job failed its 480-second owned
deadline: PID22816 exited via SIGKILL after480.111s, no full-frame report.
Full specular Solar alone compiled223.954s. This FAILED job is not image proof
or a complete startup timing. It was not repeated. Its files remain under
`.air-agents/regional-selected-gpu-20261110/` for diagnosis.

The next job compiled and executed ONLY selected regional sources, comparing
all outputs against the immutable earlier full GPU reference archive SHA
3546ffdb4d0e6be137be24fcaa651de920e47a7456b70ead4bda58e44e22446f.
Every frame word, parameter and scene buffer is independently matched before
accepting comparison. This is explicitly CROSS-REVISION output equality, not
execution/timing of the current selected full shader. No unsupported claim of
same-process speedup is inferred from it.

Owned child22368/session64642 exited0 after33.158s, no timeout or GPU errors.
Six256x192 frames: resident terrain and zeroed binding16, three samples each.
All42 complete primary/Direct/specular/atmospheric buffers byte-exact against
the frozen full reference.3342 active real sphere reflections;914/933 fine
geographic support hits independently decoded. Reflection OFF changes9986 RGB
channels; omission of each required reflection stage changes genuine RGB.
The tile128 check also passed inside the child, but tiled readbacks are not
retained separately. No actor, real texture atlas, Glass/Glossy, post or display.

Regional compile times: primary1.482s, atmosphere2.141s, Direct prepare2.465s,
lighting3.637s, Sun visibility2.443s, Sun lighting.812s; Specular expand1.888s,
lighting3.789s, Solar9.474s. Three-sample GPU medians29.098ms resident and11.207ms
unmasked. These are a controlled core sequence, NOT whole-game FPS or a clean
machine benchmark. Other Chrome tabs were never touched or reloaded.

## Durable Evidence And Checks

`docs/evidence/regional-selected-reference-20261110/qualification.zip`:
14,395,863 bytes, SHA9c4a5004c5cc6a7e3b7e15ca09ca542d3a9714197bd9e5a4270289312a7f3c3c.
The packer reconstructs current selected WGSL/RHI/contracts, independently
decodes reflection witnesses and compares all raw buffers to the pinned full
reference. Tests authenticate the archive and regenerate contracts from its
captured manifest/host. Additional tests reject wrong revision, extra/ignored
source injection, altered RHI contracts/source and fabricated reference data.
Focused12PASS. A first new-test context omitted manifest initialization;
fixed the harness by executing the captured manifest, not changing evidence.
Preview inspected: coherent doorway/sphere edges; CPU Reinhard/gamma export,
not an ordinary browser screenshot. Earlier selected3507-suite and native
check are recorded in regional-selected-admission-2026-11-10.md.

## Delivery

Clean selected build127.1s: app.d72f8aa9b8.js,
character.5db3a908a5.js, styles.be87a848e6.css. First build had only untracked QA
logs and was marked dirty, so was not published. Logs were retained under the
selected `.air-agents/regional-selected-20261110/`; a fresh clean build passed
file-package revision, HTML, five bundle hashes and four UI-asset verification.

Main fast-forwarded once from5d7cdb86d to f126b3782. Deploy42815459273 completed
SUCCESS (build-push and deploy; world-data-check intentionally skipped).
Independent trusted public HTTPS verification passed the exact revision, both
pages, all five content-hashed bundles and four UI assets. Public CI emitted
app.6c067f5f8f.js; local app.d72f8aa9b8.js is a separate clean build of the same
revision, not byte-identical obfuscator output. Each package was verified against
its own manifest. Deployment/public/local receipts are beside the GPU archive.
Local trusted HTTPS4173 already verifies the exact new revision/bundles/UI.
Only new bundle files and HTML/metadata were copied; old bundle files retained,
same listener18448/helper19792, no browser reload or extra server.

Original project goal remains ACTIVE. Native profile/default activation and
ordinary browser startup/image/console/FPS acceptance remain open; registration
and source checks are not native-window parity. This release does not close
water, lighting, mobile/XR/store or broader performance requirements.
Next inspect actual startup packet admission (coarse-only packets still choose
full), and profile ordinary Earth cost rather than repeating the frozen proof.
