# Hotdesking range correction v0.28.9

Allowed hotdesking identifiers: HD00001 through HD99999 inclusive (case-sensitive, exactly 5 digits after HD). HD00000 and identifiers with fewer or more digits are invalid. Non-hotdesking extension numbering rules are unchanged. Existing unsafe restore backup export remains blocked (HTTP 409).

Deployment must rebuild and recreate the active container. This package is not a live-PBX configuration restore.
