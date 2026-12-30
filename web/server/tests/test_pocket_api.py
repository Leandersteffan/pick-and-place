import base64
import struct
from pathlib import Path

from fastapi.testclient import TestClient

from pnp_server.app import app
from pnp_server.pocket_api import cut, opened, union

MESHES = Path(__file__).resolve().parents[2] / "app" / "src" / "builder" / "meshes"


def read_tris(raw):
    count = struct.unpack_from("<I", raw, 80)[0]
    tris = []
    for index in range(count):
        base = 84 + index * 50 + 12
        tris.append([struct.unpack_from("<3f", raw, base + corner * 12) for corner in range(3)])
    return tris


def mesh_volume(tris):
    total = 0.0
    for a, b, c in tris:
        total += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6.0
    return abs(total)


def mesh_bounds(tris):
    points = [point for tri in tris for point in tri]
    low = [min(point[axis] for point in points) for axis in range(3)]
    high = [max(point[axis] for point in points) for axis in range(3)]
    return low, high


def box_stl(x0, y0, z0, x1, y1, z1):
    p = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    quads = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))
    tris = [t for a, b, c, d in quads for t in ((p[a], p[b], p[c]), (p[a], p[c], p[d]))]
    out = bytearray(b"test".ljust(80, b" ")) + struct.pack("<I", len(tris))
    for tri in tris:
        out += struct.pack("<3f", 0, 0, 0)
        for point in tri:
            out += struct.pack("<3f", *point)
        out += struct.pack("<H", 0)
    return bytes(out)


def moved_stl(raw, dx, dy):
    out = bytearray(raw)
    count = struct.unpack_from("<I", raw, 80)[0]
    for index in range(count):
        for corner in range(3):
            at = 84 + index * 50 + 12 + corner * 12
            x, y, z = struct.unpack_from("<3f", raw, at)
            struct.pack_into("<3f", out, at, x + dx, y + dy, z)
    return bytes(out)


def test_sequin_pocket_comes_out_of_the_stock_housing():
    sequin = moved_stl((MESHES / "Sequin-subtract.stl").read_bytes(), 10, 6)
    _stl, before, after = cut([("housing.stl", box_stl(0, 0, 0, 20, 12, 3))], [("part-1.stl", sequin)])
    assert abs(before - 720) < 0.01
    assert 640 < after < 660


def test_two_separate_housings_stay_one_body_with_both_pieces():
    groove = box_stl(2, 2, 2.8, 18, 4.8, 3.0)
    _stl, before, after = cut(
        [("a.stl", box_stl(0, 0, 0, 20, 12, 3)), ("b.stl", box_stl(30, 0, 0, 40, 12, 3))],
        [("trace.stl", groove)],
    )
    assert abs(before - 1080) < 0.01
    assert before - after > 8


def test_union_of_two_touching_boxes_has_combined_bounds_and_summed_volume():
    lower = box_stl(0, 0, 0, 4, 4, 1)
    upper = box_stl(0, 0, 1, 4, 4, 2)
    tris = read_tris(union([("lower.stl", lower), ("upper.stl", upper)]))
    assert abs(mesh_volume(tris) - 32) < 0.01
    low, high = mesh_bounds(tris)
    assert all(abs(a - b) < 1e-4 for a, b in zip(low, [0, 0, 0]))
    assert all(abs(a - b) < 1e-4 for a, b in zip(high, [4, 4, 2]))


def test_endpoint_refuses_a_cut_that_misses():
    client = TestClient(app)
    res = client.post(
        "/api/pocket",
        files=[
            ("housing", ("housing.stl", box_stl(0, 0, 0, 20, 12, 3))),
            ("cutters", ("far.stl", box_stl(100, 100, 0, 101, 101, 1))),
        ],
    )
    assert res.status_code == 422
    assert "not reduced" in res.json()["detail"]


def test_imported_housing_loses_volume_when_a_part_and_a_trace_are_cut_out():
    housing = box_stl(0, 0, 0, 20, 12, 3)
    part = moved_stl(box_stl(-2, -2, 0, 2, 2, 1.5), 10, 6)
    groove = box_stl(2, 4.6, 2.8, 18, 7.4, 3.0)
    _stl, before, after = cut([("housing.stl", housing)], [("part.stl", part), ("trace.stl", groove)])
    assert abs(before - 720) < 0.01
    assert after < before


def test_imported_housing_refuses_a_cut_that_misses():
    client = TestClient(app)
    res = client.post(
        "/api/pocket",
        files=[
            ("housing", ("housing.stl", box_stl(0, 0, 0, 20, 12, 3))),
            ("cutters", ("far.stl", box_stl(100, 100, 0, 104, 104, 1.5))),
        ],
    )
    assert res.status_code == 422
    assert "not reduced" in res.json()["detail"]


def test_endpoint_returns_the_cut_housing():
    client = TestClient(app)
    res = client.post(
        "/api/pocket",
        files=[
            ("housing", ("housing.stl", box_stl(0, 0, 0, 20, 12, 3))),
            ("cutters", ("trace.stl", box_stl(2, 2, 2.8, 18, 4.8, 3.2))),
        ],
    )
    assert res.status_code == 200
    body = res.json()
    assert body["volume_after"] < body["volume_before"]
    assert len(base64.b64decode(body["housing_stl_b64"])) > 84


def test_a_part_wider_below_than_above_is_opened_up_to_its_top():
    hat = union([("rim.stl", box_stl(-4, -2, 0, 4, 2, 1.2)), ("middle.stl", box_stl(-1.5, -2, 1, 1.5, 2, 3))])
    tris = read_tris(opened("hat.stl", hat))
    assert abs(mesh_volume(tris) - 8 * 4 * 3) < 0.05
    low, high = mesh_bounds(tris)
    assert max(abs(a - b) for a, b in zip(low + high, [-4, -2, 0, 4, 2, 3])) < 0.001


def test_a_part_that_needs_no_opening_is_left_alone():
    mushroom = union([("stem.stl", box_stl(-1.5, -2, 0, 1.5, 2, 1.2)), ("head.stl", box_stl(-4, -2, 1, 4, 2, 3))])
    assert opened("mushroom.stl", mushroom) is None
    assert opened("box.stl", box_stl(0, 0, 0, 4, 4, 2)) is None


def test_open_endpoint_answers_and_names_a_bad_file():
    client = TestClient(app)
    plain = client.post("/api/open", files={"mesh": ("box.stl", box_stl(0, 0, 0, 4, 4, 2))})
    assert plain.status_code == 200 and plain.json() == {"opened": False}
    hat = union([("rim.stl", box_stl(-4, -2, 0, 4, 2, 1.2)), ("middle.stl", box_stl(-1.5, -2, 1, 1.5, 2, 3))])
    answer = client.post("/api/open", files={"mesh": ("hat.stl", hat)}).json()
    assert answer["opened"] and read_tris(base64.b64decode(answer["mesh_stl_b64"]))
    assert client.post("/api/open", files={"mesh": ("bad.stl", b"no mesh")}).status_code in (400, 422)
    assert client.post("/api/open", data={"x": "1"}).status_code == 400
