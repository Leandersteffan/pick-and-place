import base64
import json
from pathlib import Path

from fastapi.testclient import TestClient

from pnp_server.app import app

DEMO = Path(__file__).resolve().parents[2] / "fixtures" / "demo-v1"


def test_demo_tray_and_its_clearance_from_the_housing():
    spec = json.loads((DEMO / "spec.export.json").read_text(encoding="utf-8"))
    client = TestClient(app)
    res = client.post(
        "/api/tray",
        data={"spec": json.dumps(spec), "housing_bounds": json.dumps([0, 0, 20, 12])},
        files=[("meshes", ("part-2.stl", (DEMO / "part-2.stl").read_bytes()))],
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert b"facet" in base64.b64decode(body["tray_stl_b64"])[:200]
    assert body["clearance"] > 10


def test_tray_without_parts_is_refused():
    spec = json.loads((DEMO / "spec.export.json").read_text(encoding="utf-8"))
    spec["parts"] = []
    res = TestClient(app).post("/api/tray", data={"spec": json.dumps(spec)})
    assert res.status_code == 422
