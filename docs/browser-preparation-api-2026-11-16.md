# Browser pipeline API receipt

The actual combined Earth QA scene's existing Settings/System diagnostic
download was invoked once. Browser automation timed out waiting for the
download event and subsequently lost its debugger attachment; the JSON file
nevertheless appeared successfully. No reload/retry or browser restart was
performed. Settings may still be open in the QA tab.

The exported renderer preparation API is now runtime-verified, closing that
narrow open gate in `pipeline-preparation-export-2026-11-16.md`. The retained
derived receipt `evidence/browser-preparation-api-20261116.json` contains only
device/cache/core/preparation data, omitting settings, assets, paths and URL.
It is CPU API telemetry, not raw shader provenance or a GPU completion receipt.

At capture the device had18cache entries/18misses,0hits,0evictions,
0uncached builds,1active/1peak build and0rejections. All17module diagnostics
completed. The sole pending operation was createComputePipelineAsync for
glassSolarLighting; no completed time is invented for it.

For glassPrepare, source108,542characters, createComputePipelineAsync waited
97,207.5ms. Its preceding getCompilationInfo wait was below100ms. DirectPrepare
pipeline API waited34,681.1ms. Thus source validation and cache eviction do not
explain this snapshot's long preparation; pipeline creation is the observed
boundary. This is not proof of isolated compiler CPU time, driver causality,
or a cold-cache comparison. A fresh document/device has no prior document's
immutable pipeline handles;0hits here is not itself a broken cache.

Three receipt tests independently check phase counts/pending preservation,
operation attribution and the derived publication's privacy boundary. The
native offline cache probe exists but is not wired into the application;
no native persistent-cache implementation or performance claim is made here.
