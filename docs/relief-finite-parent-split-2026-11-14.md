# Finite parent longitude in split GPU bounds

finite-parent-coordinate-bounds.mjs reuses the existing finite point-angle
interval branch union, changing its supported X threshold1 to.5 to match the
existing parent scalar quotient policy. Parent bounds no longer reject X sign
crossings unconditionally; positive normal Z and fixed-sign Y guards remain.
Source anchors and option dependencies fail closed. No ABI/pass-count change.
Scalar policy transformation is explicit; this is not unchanged atan2 proof.

reliefSplitSources finiteParentLongitude is OFF by default and requires portable
full-mix mode. Other stages' executable code is unchanged; retained comments
and blank lines differ, so raw module byte identity is NOT claimed for them.
Parent stage reuses existing primitives and whole-field polynomial composition.

Owned D3D12 RTX3060Ti child5028 completed exit0/22.924s, no GPU errors.
2188bounded/273unknown of2461contexts, versus1884/577 before parent policy.
Each of5runs encloses87520retained scalar channel samples. Missing-camera
control publishes no field for all2461rows, including2188incomplete candidates.
All11owned resources destroyed. Sequence timestamps around.85ms; not a paired
full-frame speed/P95/FPS result. Point preparation10.097s and parent7.828s:
startup still unacceptable, not qualified by small source sizes.

Evidence: evidence/relief-finite-parent-split-20261114/gpu.zip. Shared replay
rebuilds all4modules, validates every sample/channel, timestamps and incomplete
control for both candidate stages of this work. No renderer defaults or deploy.
Remaining273unknown contexts and actual atmosphere exclusion integration/cost
are open; do not equate2188context bounds with complete rays or visible pixels.
