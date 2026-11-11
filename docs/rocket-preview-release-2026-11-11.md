# Rocket Early Preview Release

## Selected Behavior

Runtime `e0dab0cefe1661d4f7b7382e7f2c0a26b7cbeccc` changes only the browser
Rocket startup admission in `env/browser/app.js::shouldUseProgressiveCore`.
It now uses the existing progressive Earth renderer: a real scene preview is
presented before expensive canonical lighting/reflections finish. Their actual
pending status remains visible. Precision controls and `progressiveCore=0`
remain blocking; other scene defaults and source selection are unchanged.

The pair-capable-from-start candidate is NOT enabled: canonical actor fallback
was visually exact but failed the performance gate (12.845vs6.619ms median).
Its optional preference was removed from the app, and the selected policy API
addition reverted before publication. Net production change is one predicate
plus its policy tests, not shader math, terrain data, physics or native behavior.
The ordinary v3-to-v4 bank transition still exists and remains slow.

## Evidence

Full selected Node suite:3630total/3573pass/57environment skips/0fail in57.534s.
Clean web build154.6sPASS, app.2cb82a5d23.js. Compressed raw test/build logs and
hashes: `docs/evidence/rocket-preview-release-20261111/`.

Actual GPU QA owner25680 onRTX3060Ti/D3D12 rendered a specialized single-v3
Rocket preview with32frame words before core completion. First captured frame
was7077.415ms from RHI creation, excluding previously loaded terrain/assets.
Real rigid-on/off omission changed6808pixels; lossless images inspected, no GPU
warnings/errors, owner terminal0 including cleanup19.687s/cachepending0.
This is NOT browser end-to-end load time, controlled cold-cache improvement,
canonical shading/FPS acceptance or evidence that the reported3FPS is fixed.

Detailed executed-source snapshots, positive preview controls, exact-image
candidate and FAILED fallback gate are preserved on the immutable research
commit, not silently included as production runtime:
[GPU qualification and limitations](https://github.com/Eye-Studio/air/blob/dfddd83f9524867b5505a443072540bff4dc8c45/docs/rocket-pair-bootstrap-2026-11-11.md).
Do not promote its dormant preference or unrelated research RHI wholesale.

## Delivery And Limits

Deploy42960289764 SUCCESS: build-push130324943078/deploy130326066278 completed
successfully, world-data-check skipped. Independent trusted HTTPS checks confirm
this exact revision on both airengine.tech and192.168.2.80:4173, with all13web
files mirrored dependencies-first from verified public bytes. Public/LAN/deploy
receipts are retained alongside raw checks. No duplicate deploy/Telegram test.
No user tab was controlled or reloaded. Browser Use remains unavailable; no
URL-policy/TLS workaround occurred. Heavy individual shader compilation,
ordinary browser3FPS, full native/mobile/XR parity and the broad goal stay OPEN.
