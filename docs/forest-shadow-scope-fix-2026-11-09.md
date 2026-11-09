# Forest Shadow Receiver Scope Fix

Published78ccf3c66 passed isolated GPU and extracted-method controls, but a later
lexical-scope audit found `sunReceiver` outside the renderer's try block reading
`frame`, whose let binding is inside that block. Calling the ACTUAL helper with
no global frame reproduces `ReferenceError: frame is not defined`. Earlier
extracted view tests accidentally supplied a same-function frame and therefore
did not cover this real host boundary. Do not call that coverage browser QA.

The helper now requires the current view frame explicitly. Both rigid and fog
call sites pass it. No shader, projection, buffer ABI or GPU pass changes.
`tests/static-sun-shadow-scope.test.mjs` evaluates the actual helper with NO
global frame, exercises enabled/disabled/fog/absent snapshots and checks the
explicit call sites. Existing Compare and historical source-authentication
tests remain passing; archived hashes are unchanged.

This is an urgent isolated host fix. Root night-lighting and rounded-bark
authoring are separate candidates and MUST NOT be accidentally included in the
main hotfix. Deployment and ordinary browser acceptance are separate gates.
