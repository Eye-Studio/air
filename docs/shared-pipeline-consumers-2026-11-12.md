# Shared Pipeline Consumer Lifetime

Narrow browser cache fix, no shader/math/resource-layout change. A pending
immutable pipeline previously captured only the first scene's assertOpen.
Closing that scene during module diagnostics rejected the shared build even
when another live scene had joined the same exact source/layout/device key.

Pending entries now retain synchronous consumer guards; one live consumer
admits work. All closed consumers still prevent module/pipeline admission.
Device retirement remains authoritative. Guards are cleared on settlement and
ready hits do not retain new scene closures. Completed unavoidable pipeline
creation remains reusable. Shared promise identity and exact key remain intact;
callers must still check their own lifetime before publishing a result.

Selected clean-main verification:22 Node tests PASS (cache, actual Pro graph,
device session and three new lifetime controls); pass assembly PASS. Research
integration also ran34tests including aborted-old/new-Pro overlap, exactly four
pipeline calls and no stale-old publication. These are mocked device lifecycle
checks, not a GPU timing/visual result or a cold-start speedup.

Local npm build was stopped: this selected checkout lacks the generated ETOPO
release pack and prebuild began downloading it. Only the verified owned npm
process tree was terminated. No root dist/server/tab or existing assets changed.
Full packaging must pass the existing CI dataset/build/deploy gates; local full
build is NOT claimed. Research shaders/mobile candidates are not merged here.
