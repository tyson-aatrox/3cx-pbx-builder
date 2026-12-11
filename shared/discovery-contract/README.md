# Pinned Discovery contract models

Source: https://github.com/tyson-aatrox/3cx-pbx-discovery/tree/5dd6fade4e54fb06c8b9a61ed540c98c65d6dae3/public

The listed JavaScript files are an unmodified snapshot of the transitive pure-model dependencies of Discovery's project-model.js (schema 19). They are not the Discovery application runtime, UI or server. The snapshot keeps the exact authoritative parser and migrations rather than inventing another contract. Re-pin deliberately after upstream changes and run Builder compatibility tests. The upstream contract still accepts historical siteId fields and port references; retaining them here is archival compatibility, not 3CX deployment mapping. Do not reuse consultation site coupling as engineering logic.

The source is the unmerged `discovery/workflow-simplification` development branch, pinned to the exact commit above. It also includes the pure engineering-handoff review model. The upstream site/department decoupling and inventory-only numbering semantics are adopted without changing Discovery's schema. Do not invoke legacy site-to-department generation or port management helpers in Builder.
