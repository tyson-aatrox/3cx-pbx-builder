# PBX Builder architecture

## Application boundary

PBX Builder is a separate deployment application from PBX Discovery. It receives a Discovery project JSON export and supports two deployment methods.

## Offline mode

- Browser UI for backup import, configuration editing and validation.
- Node.js application server.
- Python backup-generation tooling.
- 3CX archive templates supplied at runtime from protected storage.
- Output is a reviewed 3CX configuration backup; no live PBX connection is required.

## Live mode

- Browser UI served by a Node.js gateway.
- Gateway proxies an allowlisted API surface to the private Python middleware.
- Middleware authenticates to the target 3CX PBX and performs narrowly scoped XAPI operations.
- Sessions, PBX credentials, access tokens and internal service keys remain server-side.
- Mutations use prepare/review/approval/commit/read-back controls and are fail-closed by default.

## Relationship to Discovery

Discovery owns consultation capture and the project JSON handover. PBX Builder owns configuration/deployment. Do not merge Discovery runtime code into this repository; maintain compatibility through explicit import/export contract tests.
