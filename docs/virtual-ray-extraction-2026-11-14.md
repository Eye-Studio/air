# Shared canonical virtual-ray interval construction

Extracted the existing coordinate operation graph into
engine/world/canonical-virtual-ray-interval.mjs. Parent-ray coordinates now use
this same function; no second normalization/ray construction implementation.
It returns the whole unnormalized virtual-vector segment using existing F32
primitive models. Supplied t0/t1 and biased origin remain caller contracts.
This does not establish the accuracy of arbitrary WGSL/compiler transforms.

Four new tests include exact comparison against authenticated pre-refactor
source on all2462 retained coordinate contexts, plus257 rounded construction
samples and unsupported input guards. Six parent unit tests also pass.
The archived source SHA256 is d9aa272f0dc5a09b91a76fc980c3cd0ae0a984d46466e812c0a6dc32a1df8077.
Reference archive: evidence/virtual-ray-extraction-20261114/reference.zip.

Broader parent-coordinate-evidence test is NOT green: retained contexts omit
directionBounds/failedAxes diagnostics now emitted for unknown directions.
Pre-refactor and current outputs match all2462 contexts, confirming this
archive mismatch predates extraction. Original failing test remains unchanged;
no historical pins, acceptance gates or archival contexts were rewritten.
No GPU runtime/default activation, FPS gain or deployment is claimed.
Next connect the shared segment bounds with whole-ray geographic containment,
while deriving shell endpoint and optical-bias intervals rather than choosing
a fixed geometric reserve.
