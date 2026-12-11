# Discovery import contract

Discovery is the consultation source of truth. Builder is the engineering and deployment application. The authoritative handover is the exported `aatrox.pbx-project` JSON, currently schema 19. The Discovery contract is pinned to 5dd6fade4e54fb06c8b9a61ed540c98c65d6dae3 in `shared/discovery-contract/`.

The shared engineering workspace foundation uses the upstream parser and supported schema migrations (including typed BLF 18 → 19); retains original source text and a normalized read-only baseline separately from the proposed design; rejects unknown/invalid data; and supports validated serialization/reopen and stable-ID consultation deltas. A new engineering project can also start without a handover. These are pure model functions, not yet wired to either frontend or a persistence service. Frozen snapshots protect against accidental in-memory mutation, not malicious editing of saved files; durable provenance and secure storage remain integration work.

A handover is never deployment authorisation. Legacy site/department associations and port records are retained for reference only; there is no porting management or native site deployment. Engineering-specific fields, reconciliation, adapter mappings, BLF provisioning, actual deployment, and read-back verification remain separate work. Do not interpret consultation delta rows as deployment operations. Never commit customer handovers or credentials.

Run the shared regression tests with `node --test live/pbx-web/tests/shared-engineering-project.test.mjs` (Node 20+); the existing live CI test glob includes this suite. Both offline and live integration tests remain required before release.

## Workflow simplification checkpoint

Re-pinned to Discovery's `discovery/workflow-simplification` commit `5dd6fade4e54fb06c8b9a61ed540c98c65d6dae3`, six commits ahead of Discovery main at inspection. Independent user/DID site and department references are accepted; legacy department siteId is inert; Port is a number requirement without a required port order. The original handover is preserved. The upstream consultation review model is exposed as a separate pure function, not an engineering deployment gate. Added two regressions for these semantics. The upstream branch has not been merged; compare against Discovery's eventual release before production integration.
