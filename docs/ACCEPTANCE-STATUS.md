# Acceptance status at repository handover

## Offline Builder

- Offline UI Preview 2 source included (0.28.10).
- Syntax check passed.
- UI model regression passed.
- Simulated DOM regression passed.
- Preview 2 documentation records that Chromium visual verification was not completed; retain browser acceptance as a deployment gate.

## Live Builder

- Preview 9.3c3 was the previously accepted baseline.
- Preview 9.3c4 is included as the latest candidate, adding the searchable/compact component-library refinement.
- Preview 9.3c4 frontend tests: 107 passed.
- Preview 9.3c4 middleware tests: 85 passed.
- Preview 9.3c4 remains pending explicit browser acceptance.

## Discovery handover

Discovery remains an independent application/repository. The exported Discovery JSON is the agreed handover input for PBX Builder. Both Offline and Live import regression tests must be retained when the contract changes.
