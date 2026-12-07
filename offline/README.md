# 3CX PBX Builder

3CX PBX Builder is an Aatrox internal tool for building, importing, validating and exporting 3CX v20 configurations and complete restore backups.

## v0.28.0

- Departments are workflow Step 2, before Users.
- Users select their primary department from the departments already created.
- Departments carry stable 3CX group DNs such as `GRP0000`, `GRP0001` and onward.
- Incoming DID flows can be assigned to department-level call handling.
- Department Office Hours, Break Hours, After Hours and Holiday routes are written to the Group object.
- Generated IVRs, queues and ring groups are assigned to the selected department when the flow is department-bound.
- Vertical call-flow labels are physically aligned with their connector ports.
- Existing-backup imports preserve the source 3CX version when the resulting backup is generated.

## Runtime templates

The following version-specific files are intentionally **not** stored in Git:

- `templates/backup_1_clean.zip`
- `templates/reference-objects.xml`

Use validated, sanitised copies from the existing deployment. The installer preserves these files across updates and can import them from the legacy `/opt/threecx-generator/templates` directory during the first standalone deployment.

## Requirements

- Debian 12/13 or equivalent
- Node.js 20+
- Python 3
- rsync
- systemd for the supplied production service

## Validate

```bash
npm ci
npm run check
```

## Run locally

```bash
npm start
```

The application listens on `127.0.0.1:4173` unless `PORT` is overridden.

## Install

```bash
sudo ./install.sh
```

The standalone service defaults to port **4187** so it can be tested beside the legacy consolidated service before cutover.

See `docs/DEPLOYMENT.md`.
