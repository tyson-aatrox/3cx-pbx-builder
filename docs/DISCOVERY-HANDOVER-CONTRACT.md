# Discovery import contract

Discovery and PBX Builder are separate applications. The machine-readable handover is the Discovery project JSON export.

The current envelope uses format `aatrox.pbx-project`, schema version 16, and carries project identity/revision, consultation requirements, telephony and call-flow information, deployment mapping, handover state and accepted blocker overrides.

PBX Builder must validate and migrate the incoming project before mapping it into Offline or Live configuration. Preserve the source project and its revision; do not silently reinterpret missing or ambiguous requirements. A Discovery export is not deployment authorisation and must not enable live PBX writes by itself.

Never include PBX credentials, internal keys, provisioning passwords or reusable session tokens in Discovery JSON. Keep the same import contract and regression fixtures for both deployment methods.
