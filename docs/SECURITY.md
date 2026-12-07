# Security requirements

- Keep all repositories private.
- Do not commit `.env`, `.dev.vars`, API tokens, passwords, private keys, certificates, shared middleware keys, SQLite databases, customer exports, PBX backups or packet captures.
- Runtime 3CX backup templates must be distributed separately through protected storage.
- Live PBX credentials and access tokens must remain server-side.
- Keep live writes disabled by default and fail closed if the exact test PBX allowlist or required approval state is missing.
- Use prepare → review → explicit approval → commit → read-back for all permitted live mutations.
- Never expose a generic XAPI proxy or arbitrary PBX URL fetch endpoint.
- Keep customer PBX connectivity private and authenticated; do not expose the PBX or middleware as a public jump host.
- Record the operator, target PBX, proposed operation, approval and read-back result for live mutations.
