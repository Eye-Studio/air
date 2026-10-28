# Deployment Stage Observability

Run40668735083/build122749811021 is still authoritatively in_progress at
Build & push frontend, started10:01:09Z on fsaint-vps-2. Its supported job-log
download endpoint returned404 while live; this is not a failed job or proof of
which Docker subcommand is slow. Public remains b701630c. Do not cancel/retry
the live build, start another main deployment or send Telegram test messages.

For FUTURE runs only, .github/workflows/deploy.yml now separates frontend build,
frontend push, world-data build and world-data push. Same Dockerfiles, build
arguments, registry/tag identities and ordering; build output uses explicit
plain progress. Each operation still fails the job normally. Telegram policy,
seven existing notification steps, proxy route, concurrency and permissions are
unchanged. No cache exporter/security change, new dependency, additional build,
runtime rerun or automatic retry was introduced.

`node --test tests/deployment-notifications.test.mjs tests/geographic-docker-inputs.test.mjs`:
8PASS. Tests verify separate ordered unique fail-closed operations, identical
tags, no combined build/push command, bounded optional notifications and the
unchanged four dataset-stage import closures. This is static/source acceptance,
not execution of this future workflow or an identified fix for the current delay.
The first added test exposed CRLF-sensitive matching; normalized its input and
reran all eight. Keep this change workbranch-only until the active release ends.
