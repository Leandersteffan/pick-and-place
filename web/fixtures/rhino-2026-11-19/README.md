# Rhino slice of 19 Nov 2026

The reference for the builder. A copy of `output/` after Slice in Rhino on 19 Nov 2026: a housing, the sequin on pause layer 11, and two cloth traces from its contacts on pause layer 12. The housing was cut in Rhino. `spec.json` is the file after the pipeline wrote the tray fields back.

`src/builder/rhinoFixture.test.ts` draws the same design in the builder and checks that the spec matches this one. `web/server/tests/test_gcode_check.py` checks this printer file, and `test_builder_matches_rhino.py` slices the builder's version and compares the two printer files.

Do not regenerate it. Slice replaces `output/`, so this copy is the reference.
