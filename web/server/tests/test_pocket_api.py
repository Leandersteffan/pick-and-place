import base64
import struct
from pathlib import Path

from fastapi.testclient import TestClient

from pnp_server.app import app
from pnp_server.pocket_api import cut

MESHES = Path(__file__).resolve().parents[2] / "app" / "src" / "builder" / "meshes"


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
