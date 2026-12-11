# Discovery import contract

Discovery is the consultation source of truth. Builder is the engineering and deployment application. The authoritative handover is the exported `aatrox.pbx-project` JSON, currently schema 19. The Discovery contract is pinned to 6b402a8ffde8d1fa2b999d0bb86d498cd537c9fd in `shared/discovery-contract/`.

The shared engineering workspace foundation uses the upstream parser and supported schema migrations (including typed BLF 18 → 19); retains original source text and a normalized read-only baseline separately from the proposed design; rejects unknown/invalid data; and supports validated serialization/reopen and stable-ID consultation deltas. A new engineering project can also start without a handover. These are pure model functions, not yet wired to either frontend or a persistence service. Frozen snapshots protect against accidental in-memory mutation, not malicious editing of saved files; durable provenance and secure storage remain integration work.

A handover is never deployment authorisation. Legacy site/department associations and port records are retained for reference only; there is no porting management or native site deployment. Engineering-specific fields, reconciliation, adapter mappings, BLF provisioning, actual deployment, and read-back verification remain separate work. Do not interpret consultation delta rows as deployment operations. Never commit customer handovers or credentials.

Run the shared regression tests with `node --test live/pbx-web/tests/shared-engineering-project.test.mjs` (Node 20+); the existing live CI test glob includes this suite. Both offline and live integration tests remain required before release.
