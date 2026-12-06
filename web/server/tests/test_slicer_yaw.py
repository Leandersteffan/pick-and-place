import math

from pipeline.geometry import straighten_sliced_mesh, yaw_to_mesh
from pipeline.geometry import _rotate_move_line


def _stl(path, points):
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("solid shape\n")
        for point in points:
            handle.write("  facet normal 0 0 1\n    outer loop\n")
            for _ in range(3):
                handle.write("      vertex {0} {1} 0\n".format(point[0], point[1]))
            handle.write("    endloop\n  endfacet\n")
        handle.write("endsolid shape\n")


def _turned(points, angle, center):
    cosine = math.cos(math.radians(angle))
    sine = math.sin(math.radians(angle))
    moved = []
    for x, y in points:
        dx = x - center[0]
        dy = y - center[1]
        moved.append((center[0] + cosine * dx - sine * dy, center[1] + sine * dx + cosine * dy))
    return moved


def _gcode(path, points):
    lines = [";LAYER_CHANGE\n"]
    for x, y in points:
        lines.append("G1 X{0:.3f} Y{1:.3f} E0.1\n".format(x, y))
    lines.append(";TYPE:Custom\nG1 X999 Y999 E0.1\n")
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.writelines(lines)


L_SHAPE = [(0, 0), (20, 0), (20, 6), (6, 6), (6, 16), (0, 16)]


def test_a_right_angle_turn_is_put_back(tmp_path):
    mesh = tmp_path / "shape.stl"
    gcode = tmp_path / "part.gcode"
    _stl(mesh, L_SHAPE)
    centre = (10, 8)
    _gcode(gcode, _turned(L_SHAPE, -90, centre))
    assert yaw_to_mesh(str(mesh), str(gcode)) == 90
    assert straighten_sliced_mesh(str(mesh), str(gcode)) == 90
    text = gcode.read_text(encoding="utf-8")
    assert "X999" in text
    for x, y in L_SHAPE:
        assert "X{0:.3f}".format(x).rstrip("0").rstrip(".") in text or "X{0}".format(x) in text.replace(".000", "")
    # The custom section after the layers is the prime, and it stays where it was.
    assert text.strip().endswith("G1 X999 Y999 E0.1")


def test_a_matching_toolpath_is_left_alone(tmp_path):
    mesh = tmp_path / "shape.stl"
    gcode = tmp_path / "part.gcode"
    _stl(mesh, L_SHAPE)
    _gcode(gcode, L_SHAPE)
    before = gcode.read_text(encoding="utf-8")
    assert yaw_to_mesh(str(mesh), str(gcode)) == 0
    assert straighten_sliced_mesh(str(mesh), str(gcode)) == 0
    assert gcode.read_text(encoding="utf-8") == before


def test_an_arc_turns_with_its_offset():
    line, position = _rotate_move_line("G1 X10 Y0 E0.1\n", 90, (0.0, 0.0), (None, None))
    assert line.startswith("G1 X0 Y10")
    turned, _position = _rotate_move_line("G2 X0 Y10 I0 J5 E0.2\n", 90, (0.0, 0.0), position)
    assert "X-10" in turned
    assert "Y0" in turned
    assert "I-5" in turned
    assert "J0" in turned
