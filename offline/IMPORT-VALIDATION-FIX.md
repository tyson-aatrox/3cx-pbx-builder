# Imported shared system objects

Existing queues, ring groups and IVRs read from a PBX backup are tagged `importedExisting`. References to these objects are not newly planned resources. Duplicate system-extension checks and required-agent/member checks apply only to newly authored objects. The importer retains displayed data and the original object number.

This does not implement a safe 3CX restore backup exporter. Production restore-backup export remains disabled. It does not infer absent queue membership.
