# WorldCover RGB Release bc7877c9

Runtime revision bc7877c9334b0eb660ab5e90d15351117a485cd2 is deployed.
CI41043282521 completed SUCCESS, one push/no retry. Build-push124021050653
ran10:47:11-10:54:44 UTC on fsaint-vps-2; deploy124024137404 completed10:55:43.

Actual public `verify-web-release.mjs` passed revision, clean provenance,
both entrypoints, bundle hashes and four UI assets. Public bundle is
`app.e49bca5a9a.js`; character.88586e2d10.js, styles.be87a848e6.css.
Git/public annual-v3 preparation SHA256 matches
`c2def013d8858c4535295d6ca0b0e73935d526e6f6bef95acf6256212fd56d2a`.
All14 public PNG bytes/hashes verified:7,930,418 bytes. V3 on-demand metadata
HEAD for12/4952/779 returned200 with X-Air-World-Data=1, without a new cook.
Compare metadata with Git blobs, not Windows CRLF working-copy bytes.

Implementation and immutable migration method:
`docs/worldcover-physical-rgb-2026-10-30.md`. Production nginx and CI's data
proxy probe were updated together, with an explicit version-routing test.
Existing raw COG ranges remain reusable; old cooked generations stay untouched.
No shader formulas, relief geometry, reflection quality or sample count changed.

Local b4413a60 has identical runtime source to bc7877c9; the latter additionally
changes nginx, CI and a routing test. Full2437 Node PASS/0FAIL/1skip including
actual Naga; final routing/Docker13 focused PASS. Clean builds143.1s and139.1s.

Local ordinary Earth reached required atmosphere/glass/specular ready, errors[].
Actual GPU material readback confirms corrected mean linear RGB
[0.286797,0.192505,0.120850], rather than old[0.120842,0.192496,0.286612].
Evidence in coordinator `docs/evidence/planet-regression-isolation-2026-10-30/`:
terrain-hit-material-rgb-b441.json and terrain-rgb-b441-ready*.

This proves the color correction reaches the local ordinary renderer and the
correct assets/routes are public. It does NOT certify final planetary terrain
appearance, public ordinary image/FPS, all-world photographic completeness or
native gameplay parity. The observed camera is close to house/actor. NVIDIA
core startup still took about120s; background reflection compilation was longer.
No startup-speed or frame-time gain is claimed for this data correction.

Next measured task: full-feature specular-stage attribution with bounded GPU
submission, not rolling background1Hz FPS. Overall goal remains active.
