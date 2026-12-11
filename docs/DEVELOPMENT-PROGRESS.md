# Autonomous development checkpoint — 2026-12-11

Development branch only; no production deployment or PBX writes.

## Implemented in this checkpoint

- Pin the existing Discovery schema 19 model and pure validation/migration dependencies rather than writing a divergent parser.
- Shared workspace model for import, new project, immutable in-memory source baseline, validated edit, save serialization, reopen and consultation delta.
- Synthetic tests covering typed BLF, schema 16/18/19, original source preservation, invalid references and forbidden authorisation.

## Outstanding and blocked

Desktop Commander reported all registered devices offline; local sandbox cannot resolve GitHub. The connected GitHub repository was accessible. Existing public Builder main is the historical 0.28.10 / 0.29.1-preview9.3c4 baseline; any newer unpushed work has not been inspected. Existing lab .env, backup templates, Department Manager, Outbound Rules utility and engineering knowledge were not verified. No lab authentication or restore was attempted. CI and browser acceptance must be verified; this checkpoint is not a production-ready release.

Next: reconcile this checkpoint against the newest local development work, consolidate shared UI using Discovery as authoritative reference, connect workspace model to both adapters and secure persistence, implement independent sites/departments and verified mappings, then complete deployment planning, execution and lab acceptance. No unsupported writes are enabled by this commit.

## Workflow simplification checkpoint

Re-pinned to Discovery's `discovery/workflow-simplification` commit `5dd6fade4e54fb06c8b9a61ed540c98c65d6dae3`, six commits ahead of Discovery main at inspection. Independent user/DID site and department references are accepted; legacy department siteId is inert; Port is a number requirement without a required port order. The original handover is preserved. The upstream consultation review model is exposed as a separate pure function, not an engineering deployment gate. Added two regressions for these semantics. The upstream branch has not been merged; compare against Discovery's eventual release before production integration.
