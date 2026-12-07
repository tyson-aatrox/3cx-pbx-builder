# Security requirements

- Keep all repositories private.
- Do not commit `.env`, `.dev.vars`, API tokens, passwords, private keys, certificates, shared middleware keys, SQLite databases, customer exports, PBX backups or packet captures.
- Runtime 3CX backup templates must be distributed separately through protected storage. Never commit real PBX FQDNs, tenant/customer UUIDs or environment-specific host allowlists.
- Live PBX credentials and access tokens must remain server-side.
- Keep live writes disabled by default. Supply PBX_PILOT_ALLOWED_HOSTS and PBX_WRITE_ALLOWED_HOST only through server-side deployment configuration; require an exact FQDN match, reject wildcards/IPs, and fail closed if either is missing.
- Use prepare → review → explicit approval → commit → read-back for all permitted live mutations.
- Never expose a generic XAPI proxy or arbitrary PBX URL fetch endpoint.
- Keep customer PBX connectivity private and authenticated; do not expose the PBX or middleware as a public jump host.
- Record the operator, target PBX, proposed operation, approval and read-back result for live mutations.
