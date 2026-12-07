# Changelog

## 0.28.3 - 2026-09-17

- Renamed the product-facing tool to **3CX PBX Builder**.
- Updated the browser title, application header, landing screen, service description, startup log, installer output and documentation.
- Kept the existing repository name, systemd unit filename, deployment directory, Nginx route and port 4187 unchanged.
- Corrected the install script's displayed listener from the stale 4180 value to 4187.


## 0.28.2 - 2026-09-17

- Reduced the Time-based Routing block from the generic four-output size to a compact 328px × 108px layout.
- Reduced Time-based Routing output-label width to remove excess side whitespace while preserving readable Office, Break, After Hours and Holiday labels.
- Updated connector geometry to use the rendered node height as well as width, keeping SVG lines attached to the visible output ports.


## 0.28.1 - 2026-09-16

- Removed Office Hours, Break Hours, After Hours and Holidays outputs from Call Queues, Ring Groups and Digital Receptionists.
- Restored Queue Timeout/Overflow, Ring Group No Answer, and Digital Receptionist digit/No Input outputs as their only functional exits.
- Kept the v0.28.0 dynamic connector geometry fix so visible ports and SVG line origins remain aligned.
- Kept time-period outputs exclusively on the dedicated Time-based Routing block and department-level call handling.


## 0.28.0 - 2026-09-16

- Fixed call-flow connector geometry so SVG lines originate from the exact visible connector positions.
- Added Office Hours, Break Hours, After Hours and Holidays schedule exits to Queues, Ring Groups and Digital Receptionists while retaining their normal overflow/menu outputs.
- Added backup serialization and import support for call-handling routes on Queue, Ring Group and IVR objects.
- Changed the standalone service default port to 4187.

## 0.27.0 - 2026-09-16

- Extracted the full 3CX Configuration Generator as a standalone project package.
- Moved Departments to workflow step 2 and Users to step 3.
- Retained user-to-department dropdown assignment and made department creation precede user configuration.
- Added stable GRPxxxx identifiers to department state and imported backup data.
- Added department-aware DID routing and department Group call-handling routes.
- Assigned generated IVR, queue and ring-group objects to the selected department.
- Aligned vertical call-flow route labels with their actual connector ports.
- Kept imported-backup source version preservation.
