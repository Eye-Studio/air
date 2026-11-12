# Shared Pipeline Consumer Fix

Research runtime59a10b685; selected clean-main runtime d0ae2872c and documented
revision16539b1256d668a8a4adf919c07fe95dac7a4605. No shader-source/ABI/visual change.

Reproduced two failures before fix: first owner cancels during module diagnostics
while another live scene shares exact source/layout/device; and unconditional
second consumer joins before canceled first admission. The first assertOpen
formerly rejected the shared promise, forcing later duplicate compilation.

Cache entries now keep pending synchronous consumer assertions, admit work if
any consumer is live, and clear closures after settlement. Ready hits do not
retain new guards. All dead consumers stop further expensive work; device
retirement overrides any guard. Immutable results that finish during cancellation
remain cached. Each caller's own post-await lifetime still gates publication.
No promise replacement, cache-key relaxation, shader/compiler setting change.

Root34lifecycle/actual-source tests PASS, selected22tests PASS and both assembly
checks PASS. New Pro integration aborts old scene while replacement shares trace:
exactly4pipeline calls/0cache rejections, new graphready/oldpromise rejects.
These are mocked-device lifecycle results, not measured browser FPS/cold startup.

Selected local npm build stopped after missing generated ETOPO pack caused a
fresh download. Only owned verified npm tree28344/.../10244 killed; rootdist,
localHTTPS and usertabs unchanged. No completed local fullbuild claim.

Main push accepted; deploy43180195458 COMPLETED/SUCCESS. Frontend/world-data
build and push, SSH publication, public HTTPS verification and normal deployed
Telegram card all succeeded. No extra Telegram test/repeated deploy.

Independent coordinator verification with trusted system CA:
`node tools/verify-web-release.mjs https://airengine.tech/ 16539b1256d668a8a4adf919c07fe95dac7a4605`
PASS: exact revision/clean build, HTML references, all6bundle contents and4UI
assets. builtAt2026-11-12T08:09:00.299Z; app.e4514b5ff5.js1883582B,
character.ff5fea6705.js1130814B. Verification is public content/delivery evidence,
NOT GPU/visual/FPS or cold-start acceptance. Research vector/source experiments
and mobile commit are not part of this selected release. Delivery is CLOSED;
do not redeploy, repoll this completed run or repeat notification tests.
