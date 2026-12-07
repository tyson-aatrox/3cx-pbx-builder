# Live Builder source

This directory contains the latest isolated Live Builder source candidate from Preview 9.3c4.

- `pbx-web/` contains the web gateway and browser application.
- `middleware/` contains the Python service responsible for authenticated 3CX XAPI communication.
- `tests/` contains middleware regression tests.
- `pbx-web/tests/` contains browser-side model and workflow tests.

The original sandbox Compose file and its environment-specific hostnames, extension allowlists and secret-file mounts were deliberately not copied. Create deployment configuration from the documented architecture for each environment; never reuse a sandbox configuration as a production deployment manifest.

The current Live application is not yet Cloudflare-native. See the repository migration plan.
