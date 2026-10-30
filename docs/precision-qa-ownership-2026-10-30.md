# Precision QA Scene Ownership

Source: env/browser/app.js appendPrecisionQANodes. Five document-level appends
in the fixed-view label, metrics, turn control, water and material controls now
belong to the existing sceneLifetime AbortSignal. Retirement removes only the
owned nodes, once; already-retired owners cannot append a replacement. Ordinary
scene state, seed, shader code and frame scheduling are unchanged.

Observed before the patch: three entries in the comparison document left three
precision labels/metrics in the menu. This was QA-only DOM accumulation, not
proof of the ordinary game FPS cause. Worker Archimedes made the bounded patch;
coordinator verified its entire app diff against private dedb9ab0: only the
helper plus five append replacements. Root development WIP remains untouched.

Actual JSDOM test runs the extracted app UI setup across three entries for
planet-shadows, lab-turn, lab-albedo and lake-surface. It checks single ownership,
turn control, fixed seed text, unrelated DOM preservation, repeated abort and
setup after abort. Targeted suite14PASS including real Naga for the unchanged
instrumented shaders. Actual browser verification of the NEW app bundle and
ordinary/public delivery are not yet performed. No FPS claim.

Final full source suite2481PASS/0FAIL/1skip,2482total55.401s withNaga.
The two old VM fixtures were adapted to execute the real helper and identify
both complete cleanup-observer bodies, without exempting arbitrary listeners.
