import json
import re
from pathlib import Path

import pytest

from pipeline.geometry import mesh_bounds
from pnp_server.gcode_check import check, check_folder, compare, parse

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures"
RHINO = FIXTURES / "rhino-2026-11-19"
DEMO = FIXTURES / "demo-v1"


def load(folder):
    spec = json.loads((folder / "spec.json").read_text(encoding="utf-8"))
    gcode = (folder / "combined_output.gcode").read_text(encoding="utf-8", errors="replace")
    tray = mesh_bounds(str(folder / "tray.stl"))
    housing = mesh_bounds(str(folder / spec["housing"].replace(".3mf", ".stl")))
    return spec, gcode, tray, housing


def shift_after_pause(gcode, dy):
    """Move the housing, places, tamps, and holes by dy. Picks and wipes stay."""
    head, tail = gcode.split("\nPAUSE\n", 1)

    def move(match):
        return "Y{0:.4f}".format(float(match.group(1)) + dy)

    lines = []
    picking = False
    for line in tail.split("\n"):
        if line.startswith(";Pick Sequence"):
            picking = True
        elif line.startswith(";Place Sequence"):
            picking = False
        wipe = re.search(r"X2[25]0(\s|$)", line)
        if re.match(r"G[0-3] ", line) and not picking and not wipe:
            line = re.sub(r"Y(-?\d*\.?\d+)", move, line)
        lines.append(line)
    return head + "\nPAUSE\n" + "\n".join(lines)


@pytest.mark.parametrize("folder", [RHINO, DEMO], ids=["rhino-2026-11-19", "demo-v1"])
def test_good_printer_files_pass(folder):
    assert check(*load(folder)) == []


def test_reads_every_move_of_the_rhino_file():
    _spec, gcode, _tray, _housing = load(RHINO)
    parsed = parse(gcode)
    assert parsed.pauses == 1
    assert parsed.housing_layers == 15
    assert [(p.kind, p.number, p.layer) for p in parsed.placements] == [("pcb", 3, 11), ("trace_cloth", 1, 12), ("trace_cloth", 2, 12)]
    pcb = parsed.placements[0]
    assert pcb.pick == pytest.approx((35.47210708949537, 7.982449974052645))
    assert pcb.pick_z == pytest.approx(2.9976194416618815 - 0.45, abs=1e-3)
    assert pcb.cool_temp == 100
    assert len(pcb.holes) == 2
    assert len(parsed.placements[1].tamps) == 2


def test_a_housing_closer_than_10_mm_fails():
    spec, gcode, tray, housing = load(RHINO)
    errors = check(spec, shift_after_pause(gcode, -8.0), tray, housing)
    assert any("apart" in e for e in errors), errors


def test_a_place_that_misses_fails():
    spec, gcode, tray, housing = load(RHINO)
    spec["parts"][0]["place"]["x"] += 1.0
    errors = check(spec, gcode, tray, housing)
    assert any("same housing shift" in e for e in errors), errors


def test_a_missing_placement_fails():
    spec, gcode, tray, housing = load(RHINO)
    gcode = gcode.replace(";Placing TRACE_CLOTH #2", ";dropped")
    errors = check(spec, gcode, tray, housing)
    assert any("never placed" in e for e in errors), errors


def test_a_wrong_pause_layer_fails():
    spec, gcode, tray, housing = load(RHINO)
    spec["parts"][2]["pause_layer"] = 12
    errors = check(spec, gcode, tray, housing)
    assert any("layer 11, the spec says 12" in e for e in errors), errors


def test_a_wrong_cool_temperature_fails():
    spec, gcode, tray, housing = load(RHINO)
    errors = check(spec, gcode.replace("M104 S100 T0", "M104 S150 T0", 1), tray, housing)
    assert any("cools to 150" in e for e in errors), errors


def test_a_wrong_tamp_depth_fails():
    spec, gcode, tray, housing = load(RHINO)
    spec["parts"][0]["tamps"][1]["type"] = 0
    errors = check(spec, gcode, tray, housing)
    assert any("tamp 2 goes to Z" in e for e in errors), errors


def test_a_trace_placed_before_the_part_it_touches_fails():
    spec, gcode, tray, housing = load(RHINO)
    swapped = gcode.replace(";Placing PCB #3", ";Placing PCB #1").replace(";Placing TRACE_CLOTH #1", ";Placing TRACE_CLOTH #3")
    errors = check(spec, swapped, tray, housing)
    assert any("part 1 is a trace on a contact of part 3" in e for e in errors), errors


def test_two_slices_of_the_same_file_compare_equal():
    _spec, gcode, _tray, _housing = load(RHINO)
    assert compare(gcode, gcode) == []
    assert compare(gcode, shift_after_pause(gcode, 5.0)) == []


def test_compare_finds_a_moved_placement():
    _spec, gcode, _tray, _housing = load(RHINO)
    moved = gcode.replace("G1 X15.585234 Y30.780784", "G1 X15.885234 Y30.780784", 1)
    assert moved != gcode
    assert compare(gcode, moved)


def test_check_folder_reads_the_spec_folder_layout(tmp_path):
    spec_dir = tmp_path / "spec"
    spec_dir.mkdir()
    for name in ("spec.json", "tray.stl", "housing.stl"):
        (spec_dir / name).write_bytes((RHINO / name).read_bytes())
    spec = json.loads((spec_dir / "spec.json").read_text(encoding="utf-8"))
    spec["housing"] = "housing.stl"
    (spec_dir / "spec.json").write_text(json.dumps(spec), encoding="utf-8")
    (tmp_path / "combined_output.gcode").write_bytes((RHINO / "combined_output.gcode").read_bytes())
    assert check_folder(str(spec_dir)) == []
