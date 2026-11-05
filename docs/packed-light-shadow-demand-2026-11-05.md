# Packed Light Count Before Character Shadow Demand

The browser host previously passed literal lineLightCount0 before actual light
packing. With shadows OFF, path mode ON and packed line lights present, it built
the full character shadow producer despite the shader's GI gate requiring fewer
than one line light. Authoritative line packing now happens first; its exact
count feeds the existing shared demand policy. The packing loop/math/order/caps
and all shader bytes are unchanged. No approximate silhouette or new default.

VM regression executes actual packing and producer admission. It checks range,
cap, mixed objects, all four arrays, CPU/GPU producer paths and restored shadows.
Zero packed lights/unknown policy retain the producer; required shadows remain.
Eleven focused tests pass. Independent review found no other character-BVH
consumer bypassing the shadow/GI gates in this state. This is scheduling proof,
not a measured FPS or visual acceptance. General Earth FPS remains open.

This release selectively ports only the host scheduling fix from research,
without GPU skin defaults, cell-cache trials, experimental terrain or ray-scene
material-sharing candidates. Research full3779PASS/65SKIP, production package
build132.8s; source cohorts differ, so clean release tests/CI delivery must be
recorded separately. Current browser URL policy blocks live image acceptance.
Clean main full suite2940PASS/58SKIP/0FAIL,75.487s; assembly check passes.
Initial worktree runs lacked dependencies and ignored BMNG tiles; existing local
stores were linked without altering tracked assets, then the full suite passed.

Delivery: runtime32155a30f5ce041d7fc4b2efc7cec59263a44851 is published. Deploy
42102250235 attempt1 failed BEFORE building because runner free disk was below
20GiB. Existing scoped build-cache recovery found nothing; read-only diagnostics
then existing scoped local-image retention removed ONE unused tag older than48h,
kept ten newest tags and every container image, touched no volumes or containers.
Free21149948KiB exceeds the unchanged20971520KiB guard. Attempt2 succeeded.
Independent HTTPS verification proves exact runtime32155a3/new app.a29a9511d4,
all five bundles and four UI assets. Receipt and complete public verifier result
are tracked. No browser/GPU image/FPS acceptance is inferred from delivery.
