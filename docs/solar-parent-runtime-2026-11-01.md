# Narrow Solar Renderer Comparison

Successor to `solar-march-exhaustion-2026-11-01.md`. The next useful gate is the
whole Specular transport in a real scene, not another unchanged one-ray query.

`prepareSolarSkyComparison` now accepts explicit `scoped-sky` (old default) or
`parent-grazing`. The latter calls the shared narrow parent-only builder. Each
source bank locks its variant once preparation starts; mismatched requests
reject before compilation or mutation. Failed same-variant preparation remains
explicitly retryable. Canonical presentation/pipeline maps never select either.

Private loopback UI query `solarSkyVariant=parent-grazing` explicitly requests and
labels the narrow variant. Runtime/status expose the actual variant; frame
targets stamp it into capture metadata. Invalid queries/variants reject.

Witness replay resolves the correct body function from this metadata rather
than assuming every candidate has six namespaced clones. Narrow candidates pin
the original helper20b975e0, parent TraceSample bf21c50d, unchanged point-local
helper4a256062; baseline pins ca82fedf/4a256062. Explicit null/unknown variants
and mislabeled blend composition reject. Old captures without a variant retain
their historical scoped-sky interpretation. Bracket/march adapters consume the
resolved function. Synthetic variant packets test this contract, not GPU output.

Use the existing staged private route with
`?qa=planet-shadows&framePerf=1&gpuPassPerf=1&solarSkyCompare=1&solarSkyVariant=parent-grazing&solarSkyWitness=346,202`.
Keep the existing tab. Prepare once, compare actual views, retain raw findings.
The demonstrated canonical false MISS requires geometry-based adjudication;
do not relax the HDR threshold or call an unexplained difference acceptable.
Other Solar callers, moving views and whole-frame cost remain separate gates.

Host/source tests exercise both actual shared transforms, bank locking, falsey
errors/retries, retirement, UI variant forwarding, actual metadata stamping and
Naga of the three replay closures. No default/native/public runtime activation.
