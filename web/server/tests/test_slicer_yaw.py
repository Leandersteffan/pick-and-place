import math

import pytest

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


def _walls(outline, bottom, top):
    """Two upright triangles for each side of the outline."""
    lines = []
    for (ax, ay), (bx, by) in zip(outline, outline[1:] + outline[:1]):
        for corners in (((ax, ay, bottom), (bx, by, bottom), (bx, by, top)), ((ax, ay, bottom), (bx, by, top), (ax, ay, top))):
            lines.append("  facet normal 0 0 1\n    outer loop\n")
            lines.extend("      vertex {0} {1} {2}\n".format(*corner) for corner in corners)
            lines.append("    endloop\n  endfacet\n")
    return "".join(lines)


@pytest.mark.parametrize("turn", [0, 90, 180, 270])
def test_a_box_open_at_the_front_is_put_back_the_right_way_round(tmp_path, turn):
    # The opening is under a closed top, so from above the front looks like the back.
    # A phone stand came out turned by half a turn this way, with plastic on its traces.
    opened = [(0, 0), (12, 0), (12, 10), (18, 10), (18, 0), (30, 0), (30, 20), (0, 20)]
    mesh = tmp_path / "box.stl"
    gcode = tmp_path / "part.gcode"
    walls = _walls(opened, 0, 1) + _walls([(0, 0), (30, 0), (30, 20), (0, 20)], 1, 2)
    mesh.write_text("solid box\n" + walls + "endsolid box\n", encoding="utf-8", newline="\n")
    edge = [(0.5, 0.5), (11.5, 0.5), (11.5, 10.5), (18.5, 10.5), (18.5, 0.5), (29.5, 0.5), (29.5, 19.5), (0.5, 19.5), (0.5, 0.5)]
    fill = [((x if row % 2 else 29 - x) + 0.5, row + 0.5) for row in range(20) for x in range(30)]
    lines = [";LAYER_CHANGE\n"]
    for height, path in ((0.4, edge), (1.4, fill)):
        path = _turned(path, -turn, (15, 10))
        lines.append(";Z:{0}\nG0 X{1:.3f} Y{2:.3f}\n".format(height, *path[0]))
        lines.extend("G1 X{0:.3f} Y{1:.3f} E1\n".format(x, y) for x, y in path[1:])
    lines.append(";TYPE:Custom\n")
    gcode.write_text("".join(lines), encoding="utf-8", newline="\n")
    assert yaw_to_mesh(str(mesh), str(gcode)) == turn


def test_an_arc_turns_with_its_offset():
    line, position = _rotate_move_line("G1 X10 Y0 E0.1\n", 90, (0.0, 0.0), (None, None))
    assert line.startswith("G1 X0 Y10")
    turned, _position = _rotate_move_line("G2 X0 Y10 I0 J5 E0.2\n", 90, (0.0, 0.0), position)
    assert "X-10" in turned
    assert "Y0" in turned
    assert "I-5" in turned
    assert "J0" in turned
