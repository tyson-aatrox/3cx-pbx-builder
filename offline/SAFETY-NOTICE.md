# v0.28.6 — Production restore-backup export safety lock

This is a containment release, NOT a lossless backup exporter.

- The POST /api/generate-backup route returns HTTP 409.
- The generator also refuses direct command-line execution.
- The browser removes the enabled restore-backup action and warns users.
- Original 3CX backups must remain untouched. Prior generated backups must not be used for production restoration.
- setupconfig.xml, planning CSV, and project JSON remain available; none is a verified equivalent of a full original backup.
- A future replacement exporter must accept the original archive, maintain an explicit allowlist of reversible edits, preserve all unmodified members and opaque credential/device structures, compare source/output, and pass isolated 3CX restore tests.

The original user-supplied backup may contain credentials. Do not share audit reports that include secret values.
