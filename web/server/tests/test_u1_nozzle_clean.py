"""A Snapmaker U1 wipe calls the printer's own nozzle clean instead of driving to X 220 Y 15.

Orca's start is copied unchanged. Only the wipes this program inserts are different.
The clean macro leaves the axes relative. Orca then calls the idle move, which
puts that mode back. The next plain line is G90 and names X and Y.
"""

import re

import pytest

from pipeline.assemble import Part, assemble
from pipeline.slicer import printer_setup

CLEAN = "ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD"
DISCARD = "MOVE_TO_DISCARD_FILAMENT_POSITION"
IDLE = "MOVE_TO_XY_IDLE_POSITION_EXTRUDER"
WIPE_COMMENT = ";Nozzle Wipe Sequence"

PARTS = [
    {
        "type": "pcb",
        "pick": {"x": 30.0, "y": 40.0, "z": 3.0},
        "place": {"x": 120.0, "y": 130.0, "z": 2.0},
        "pause_layer": 1,
        "size": {"x": 7.0, "y": 5.0, "z": 2.0},
        "prinjection": [
            {"x": 118.0, "y": 128.0, "z": 2.0},
            {"x": 122.0, "y": 132.0, "z": 2.0},
        ],
    },
    {
        "type": "trace_cloth",
        "pick": {"x": 60.0, "y": 40.0, "z": 0.4},
        "place": {"x": 110.0, "y": 125.0, "z": 2.2},
        "pause_layer": None,
        "length": 14.0,
        "width": 2.8,
        "height": 0.2,
        "horizontal": True,
        "tamps": [
            {"x": 104.0, "y": 125.0, "z": 2.2, "type": 0},
            {"x": 116.0, "y": 125.0, "z": 2.2, "type": 3},
        ],
    },
]

SETUP = """; fake Orca start for a Snapmaker U1
PRINT_START
T0
G90
MOVE_TO_DISCARD_FILAMENT_POSITION
ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD
MOVE_TO_XY_IDLE_POSITION_EXTRUDER
FINELY_CLEAN_NOZZLE_STAGE_1
G0 Z5 F10000
T0
G1 X100 Y100 Z0.4 F3000
;LAYER_CHANGE
;Z:0.4
G1 X101 Y101 E0.5 F1800
PRINT_END
"""

HOUSING = """; fake housing
;LAYER_CHANGE
;Z:0.2
G1 Z0.2 F600
G1 E.8 F1800
G1 X121 Y131 E0.5 F1800
"""


def _build(tmp_path, designer_dir, printer):
    setup = tmp_path / "tray.gcode"
    housing = tmp_path / "housing.gcode"
    setup.write_text(SETUP, encoding="utf-8")
    housing.write_text(HOUSING, encoding="utf-8")
    out = tmp_path / "combined_output.gcode"
    prefix, wipe_location, retract_amount, use_orca = printer_setup(printer)
    spec = {"version": 1, "printer": printer, "parts": PARTS}
    assemble(
        spec,
        [Part(item) for item in PARTS],
        str(tmp_path),
        str(designer_dir),
        str(setup),
        str(housing),
        str(out),
        wipe_location,
        retract_amount,
        (0.0, 0.0),
        (0.0, 0.0),
        use_orca,
        prefix,
    )
    return out.read_text(encoding="utf-8").splitlines()


def _index(lines, text, start=0):
    for i in range(start, len(lines)):
        if lines[i].strip().startswith(text):
            return i
    raise AssertionError("{0!r} not found after line {1}".format(text, start))


@pytest.fixture
def u1_lines(tmp_path, designer_dir):
    return _build(tmp_path, designer_dir, "snapmaker u1")


def test_orca_start_is_copied_unchanged(u1_lines):
    pause = _index(u1_lines, "PAUSE")
    copied = [line.strip() for line in u1_lines[:pause]]
    expected = [line.strip() for line in SETUP.splitlines() if line.strip() != "PRINT_END"]
    assert copied == expected


def test_each_wipe_calls_the_printer_clean_and_returns_to_absolute(u1_lines):
    lines = u1_lines
    pause = _index(lines, "PAUSE")
    starts = [i for i, line in enumerate(lines) if i > pause and line.strip() == WIPE_COMMENT]
    assert len(starts) == 6
    for start in starts:
        assert lines[start + 1].strip() == CLEAN
        assert lines[start + 2].strip() == IDLE
        assert lines[start + 3].strip() == "G90"
        travel = lines[start + 4].strip()
        assert re.match(r"G1 X[-\d.]+ Y[-\d.]+ Z[\d.]+ F[\d.]+$", travel), travel


def test_u1_does_not_drive_to_the_right_hand_wipe(u1_lines):
    pause = _index(u1_lines, "PAUSE")
    bed = re.compile(r"^G[01]\s.*\bX2[25]0(\.0+)?\b.*\bY15(\.0+)?\b")
    bad = [line for line in u1_lines[pause:] if bed.match(line.strip())]
    assert bad == []


def test_u1_heat_park_uses_the_discard_move_and_does_not_extrude(u1_lines):
    park = _index(u1_lines, ";Traveling to wipe station to release...")
    wait = _index(u1_lines, "TEMPERATURE_WAIT", park)
    between = [line.strip() for line in u1_lines[park + 1:wait]]
    assert between[0] == DISCARD
    assert between[1] == "G90"
    assert not any(line.startswith(("G0", "G1", "G2", "G3")) for line in between)


@pytest.mark.parametrize(
    "printer, wipe, scrub",
    [
        ("prusa xl", r"G1 X225(\.0+)? Y-8(\.0+)? Z13(\.0+)? ", r"G1 X255(\.0+)? F12000"),
        ("prusa mini", r"G1 X150(\.0+)? Y-3(\.0+)? Z13(\.0+)? ", r"G1 X180(\.0+)? F12000"),
    ],
)
def test_prusa_keeps_its_coordinate_wipe(tmp_path, designer_dir, printer, wipe, scrub):
    lines = _build(tmp_path, designer_dir, printer)
    text = "\n".join(lines)
    assert CLEAN not in text
    assert re.search("^" + wipe, text, re.M)
    assert re.search("^" + scrub, text, re.M)
