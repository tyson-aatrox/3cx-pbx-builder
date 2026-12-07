# Server-side 3CX template assets

The Configuration Generator requires version-specific 3CX template material for complete-backup generation.

The following files are intentionally excluded from Git:

- `backup_1_clean.zip`
- `reference-objects.xml`

Use deliberately sanitised, validated copies matching the supported 3CX build. On first deployment, `install.sh` can copy these two files from the legacy `/opt/threecx-generator/templates` directory. On later deployments it preserves the files already present in the standalone application.

`voicemail-greetings.xml` is non-sensitive template content and is tracked with the project.

Do not commit customer or production PBX backups.
