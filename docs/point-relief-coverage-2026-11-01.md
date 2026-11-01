# Missing Point DEM Coverage Is Not A Service Failure

## Cause And Policy

Actual camera demand lat23/lon135 produced point region terrain/16/5040/1072.
The fixed Copernicus object is absent (authenticated provider HEAD404), not a
server crash. Provider documentation explicitly states ocean tiles are absent:
https://copernicus-dem-30m.s3.amazonaws.com/readme.html . Public GLO30 also has
limited coverage in some countries. Missing coverage is NOT proof of sea level
and must not create a zero-filled height field or replace ETOPO bathymetry.

`tools/verified-cog-source.mjs` retains the rejected HTTP status on its error.
Only404 from the fixed point-preparation provider URL becomes
`AIR_POINT_SOURCE_ABSENT`;403/429/500/network/deadline failures remain errors.
The worker forwards only this whitelisted code, not arbitrary error metadata.
The store retains a bounded region classification and returns explicit
`status:unavailable,reason:source-coverage` for failed missing-object jobs.
HTTP metadata returns200 with the canonical key/root and existing service marker;
binary/HEAD remain read-only, no fabricated assets or success receipt. Actual
failed jobs remain failed internally, do not claim admission or cook again;
subsequently verified permanent assets still reconcile to ready.

Shared `engine/terrain/point-relief-loader.mjs` validates response identity before
accepting no coverage. Optional loading returns the EXACT parent object, reports
parent/no error, and caches at most16 absent region keys. Required live migration
still rejects with the typed error: no partial source publication. Another region
can load normally; this does not globally disable detail. Explicit retry clears
negative coverage but preserves verified resident fields. Cancellation is checked
after metadata decoding before any negative cache/publication.

## Verification

61 focused loader/service/COG/cooking/deployment checks PASS. They cover ordinary
failure HTTP502, absent coverage200/no asset, unchanged parent, another region,
retry, foreign response rejection, cancellation, verified asset reconciliation,
source geometry/resampling and sidecar import closure.

Actual network probe (one run, not a mock):

```text
node --input-type=module -e "process.env.AIR_POINT_COVERAGE_LIVE='1'; await import('./tests/point-relief-coverage-live.test.mjs');"
```

PASS322.53ms: real fixed Copernicus HEAD -> actual module worker -> owned store
and ephemeral HTTP listener -> actual shared loader. Region5040/1072 classified
source-coverage, one admission claim,11 metadata requests including preparation
polls, exact parent identity, second loader call issued no request, no height
assets or receipts created. Test closed listener/worker/store/loader and removed
only its unique temporary directory. This is not browser image/GPU/FPS evidence.
The live probe is explicitly opt-in; normal tests skip external network access.

This patch changes no renderer/shader selection, geometry, imagery source or
physics data. It does not fix the full planetary FPS regression or supply fine
DEM coverage where the provider has none. Local existing HTTPS server must run
new tools before its old cached failed job can reflect the new classification.
Release/full-suite/build/public delivery gates are recorded separately.
