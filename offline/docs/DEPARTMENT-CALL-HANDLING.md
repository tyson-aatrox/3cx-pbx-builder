# Department-level DID and call handling

3CX departments are Group objects with pseudo-DNs such as `GRP0000`, `GRP0001` and `GRP0002`.

## 3CX PBX Builder behaviour

Each configured department receives or retains a stable Group DN.

An Incoming Call block exposes **Department call handling**:

- **Trunk-level routing** preserves the previous inbound-rule behaviour.
- **Department selected** makes the DID's trunk inbound rule target that department's `GRPxxxx` object.

A department-bound Time-based Routing block populates:

- Office Hours → `OfficeHoursRoute`
- Break Hours → `BreakTimeRoute`
- After Hours → `OutOfOfficeHoursRoute`
- Holidays → `HolidaysRoute`

If Break Hours is not connected, it inherits Office Hours. If Holidays is not connected, it inherits After Hours.

Generated IVRs, queues and ring groups belonging to that inbound flow are also added to the selected department's Group membership.

## Route serialisation

Department routes use native compact route strings such as `Extension.111.`, `IVR.824.`, `Queue.813.`, `External..0400000000` and `None..`.

The Group Number must exist in `DNMappings`, and the Group Name must exist in `GroupMappings` with the same mapping ID.

## Validation

Backup XML validation is necessary but does not replace a real 3CX restore test. Validate department-bound generated backups on the intended 3CX build before production use.
