# Character Fallback Texture Ownership

This release changes only browser character-pass resource ownership. It does
not enable the research shadow-query graph or fix the reported Rocket/Earth3FPS.
Shader math, scene settings, terrain, assets and native behavior are unchanged.

`rhi/character-pass.js` retains its own fallback scene/focus textures instead
of only their views. Reuploads reuse them; replacing a binding with a borrowed
view does not destroy an in-flight fallback or the borrowed resource. Disposal
destroys owned fallbacks and clears their references, including repeated calls.

Actual full-RHI QA found four8B fallback textures still live after two owners
disposed. After the repair all212resources were explicitly destroyed; original
canonical reference images remain byte-identical. This32B leak is not a severe
FPS explanation. The separate rejected shadow experiments remain defaultOFF and
are not included in this selected production checkout.

[Full-RHI research evidence and limits](https://github.com/Eye-Studio/air/blob/codex/packed-light-shadow-release/docs/lab-character-specular-rhi-2026-11-11.md)
retain raw captures, independent validation and the source-specific ownership
failure. Source-byte matching is not a claim that every selected scene/browser
was executed again. Browser Use was unavailable; no user tabs were touched.

Selected verification:3631tests/3574PASS/57environment skips/0FAIL,56.8285108s;
pass assembly succeeds. Local web build151.5sPASS (precommit dirty revision,
validation only, NOT the publication artifact). Initial8test failures were
GPUTexture mocks lacking destroy(); their API was fixed without weakening
vertex/upload assertions. Dedicated tests cover owned/borrowed/reupload/dispose.
Raw logs/hashes live in `docs/evidence/character-fallback-release-20261111/`.
No Cargo/native build was run for this JS-only ownership repair.

Publication remains pending until the new main revision is deployed and its
exact public/LAN bytes verified. Do not reuse the older runtime's delivery
receipt, repeatedly deploy, or send Telegram network-test messages.
