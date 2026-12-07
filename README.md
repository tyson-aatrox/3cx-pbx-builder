# 3CX PBX Builder

Aatrox application repository containing the two deployment methodologies for 3CX PBX configuration:

- **Offline Builder**: imports and edits a 3CX backup, validates the configuration, and generates a deployment backup.
- **Live Builder**: connects to a 3CX PBX through a protected server-side gateway, discovers existing configuration, prepares changes, reviews them, and applies only explicitly permitted operations.

Discovery is a separate application and repository: [3cx-pbx-discovery](https://github.com/tyson-aatrox/3cx-pbx-discovery). The Discovery JSON project export is the handover input for PBX Builder. Keep that contract stable and test it whenever either application changes.

## Repository layout

- `offline/` — standalone offline builder, based on accepted Offline UI Preview 2 (application version 0.28.10).
- `live/pbx-web/` — live builder web application, including the latest Preview 9.3c4 candidate.
- `live/middleware/` — Python middleware for authenticated, server-side 3CX XAPI access.
- `live/tests/` — middleware regression tests.
- `docs/` — architecture, security and Cloudflare migration guidance.

The Offline and Live UIs intentionally retain separate release paths while the shared design and component parity work continues. Avoid consolidating duplicated modules until regression coverage exists for both operating modes.

## Current source baselines

| Area | Baseline | Status |
|---|---|---|
| Offline | 0.28.10, UI Preview 2 | Syntax and UI regression tests passed |
| Live | 0.29.1-preview9.3c4 | Latest candidate included; Preview 9.3c4 acceptance is still pending |
| Live middleware | Preview 9.3c4 | 85 automated tests passed |
| Live web | Preview 9.3c4 | 107 automated tests passed |

Preview 9.3c3 was the previously accepted live call-flow baseline. Preview 9.3c4 includes the subsequent searchable component-library refinement. Keep that distinction visible until browser acceptance is recorded.

## Validate locally

### Offline Builder

Requires Node.js 20+ and Python 3.

```bash
cd offline
npm ci
npm run check
node tests/ui-dom-preview2.cjs
```

### Live Builder

Requires Node.js 20+ and Python 3.12+.

```bash
cd live/pbx-web
node --test tests/*.test.mjs
cd ../..
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=live/middleware python3 -m unittest discover -s live/tests -v
```

## Runtime templates and secrets

Version-specific 3CX backup templates are intentionally not stored in Git:

- `backup_1_clean.zip`
- `reference-objects.xml`

Supply validated, sanitised copies from protected deployment storage. Never commit PBX credentials, internal shared keys, application passwords, customer backups, database files, or live environment files.

Live PBX credentials and XAPI tokens must remain server-side. The browser must never receive System Owner credentials, internal middleware keys, or reusable PBX access tokens.

## Cloudflare migration status

This repository is a source handover baseline, not a claim that PBX Builder is already Cloudflare-native.

- Offline backup generation currently relies on Node.js and Python tooling. The backup generation path needs a Workers-compatible implementation or a separately protected execution service.
- Live PBX access currently uses a Node.js web gateway and Python middleware. The gateway, authentication/session handling, outbound PBX connectivity, and middleware need a deliberate Workers migration or protected private-service design.
- Discovery JSON import/export must remain compatible across Offline and Live workflows.
- Cloudflare Access / Entra ID should be the external identity boundary; application authorisation and server-side PBX credential handling remain mandatory.

See `docs/CLOUDFLARE-MIGRATION.md` and `docs/SECURITY.md`.