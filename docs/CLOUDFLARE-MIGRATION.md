# PBX Builder Cloudflare migration plan

## Guiding architecture

Keep Discovery and PBX Builder as independent Workers applications with a versioned JSON handover contract. PBX Builder retains Offline and Live deployment methodologies.

## Phase 1 — repository and CI baseline

- Preserve the accepted Offline and Live source baselines.
- Run the existing model, UI, middleware and import regression suites in CI.
- Keep release status explicit: accepted baseline versus candidate.
- Keep 3CX runtime templates and all secrets outside Git.

## Phase 2 — Offline Builder

- Port the static application UI to a Cloudflare Worker with Assets.
- Replace Node/Python backup generation with a Workers-compatible implementation, or retain it as a separately authenticated and isolated execution service.
- Preserve 3CX backup archive members, passwords, BLFs, handset assignments, routing and version metadata.
- Keep backup generation disabled until byte-for-byte and restore-validation tests pass against known synthetic fixtures.

## Phase 3 — Live Builder

- Move the web UI and suitable API routes to Workers.
- Port the Python middleware operations to TypeScript or keep them as a private service behind a strict service boundary.
- Preserve prepare → review → explicit approval → commit → read-back semantics.
- Keep PBX credentials and tokens server-side; never expose them to browser JavaScript.
- Enforce exact PBX host allowlists, TLS validation, session binding, short-lived approvals, rate limits, audit records and fail-closed write defaults.
- Determine how Workers will reach customer PBXs. Private/on-prem PBXs may require a site connector or Cloudflare Tunnel; do not assume they are publicly reachable.

## Phase 4 — shared identity and persistence

- Use Cloudflare Access with Entra ID for the external identity boundary.
- Retain application-level roles and authorisation checks.
- Select D1/KV/R2 only where their data and consistency characteristics fit the workload.
- Keep credentials and internal keys in Cloudflare secrets, not Worker variables or source control.

## Phase 5 — end-to-end acceptance

- Discovery export → Offline import.
- Discovery export → Live import.
- Round-trip and schema migration tests.
- Offline generated backup restore validation.
- Live read-only discovery, prepared change review, tightly scoped write and direct PBX read-back on a disposable test PBX.
- Regression testing for BLFs, passwords, forwarding, handset assignments, DID ownership and call-flow routing.
