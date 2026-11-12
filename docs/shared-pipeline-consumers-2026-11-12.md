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

Main push accepted; deploy43180195458 observed in_progress/build frontend.
Headroom and initial Telegram card succeeded. Publication/public-byte validation
still PENDING; no extra Telegram test/repeated deploy. Research vector/source
experiments and mobile commit are not part of this selected release.
