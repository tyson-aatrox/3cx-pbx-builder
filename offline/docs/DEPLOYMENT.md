# Standalone deployment

3CX PBX Builder is designed to run independently from the legacy `threecx-internal-utilities` service.

## First deployment

```bash
git clone <your-private-repository-url> threecx-configuration-generator
cd threecx-configuration-generator
sudo ./install.sh
```

The installer deploys to `/opt/threecx-configuration-generator`, preserves existing standalone backup templates, imports the two required runtime templates from `/opt/threecx-generator/templates` on the first migration when available, installs `threecx-configuration-generator.service`, and listens on `127.0.0.1:4187`.

This lets the existing consolidated service continue running on port 4173 while the standalone generator is tested.

## Validate

```bash
curl -I http://127.0.0.1:4187/
systemctl status threecx-configuration-generator.service
```

Test at minimum blank configuration, existing-backup import, user department assignment, department-level DID call flow, and backup generation/restore into a disposable 3CX system.

## Nginx

```nginx
location /internal/config-generator/ {
    proxy_pass http://127.0.0.1:4187/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

The trailing slash on `proxy_pass` strips the external prefix so static assets and the relative `api/generate-backup` endpoint resolve against the standalone service.

Only update the Internal Tools Dashboard card after this deployment has been validated.
