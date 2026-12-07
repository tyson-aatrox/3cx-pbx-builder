# Live Builder source

This directory contains the latest isolated Live Builder source candidate from Preview 9.3c4.

- `pbx-web/` contains the web gateway and browser application.
- `middleware/` contains the Python service responsible for authenticated 3CX XAPI communication.
- `tests/` contains middleware regression tests.
- `pbx-web/tests/` contains browser-side model and workflow tests.

The original sandbox Compose file and its environment-specific hostnames, extension allowlists and secret-file mounts were deliberately not copied. Create deployment configuration from the documented architecture for each environment; never reuse a sandbox configuration as a production deployment manifest.

The current Live application is not yet Cloudflare-native. See the repository migration plan.

## Pilot target configuration

Live write targets are not embedded in source. Configure PBX_PILOT_ALLOWED_HOSTS as a comma-separated list of exact FQDNs and set PBX_WRITE_ALLOWED_HOST to one of those entries. Wildcards and IP addresses are rejected, and writes remain disabled if either setting is missing. Keep both values in protected deployment configuration, never in Git.

The optional legacy holiday-write path additionally requires HOLIDAY_WRITE_ALLOWED_HOST and HOLIDAY_WRITE_CUSTOMER_UUID, alongside its existing write gates. Both are empty by default.
