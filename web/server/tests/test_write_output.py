"""write_project_output writes the right files; /api/slice honours write_output."""

import json
import os
import shutil
import sys

import pytest
from fastapi.testclient import TestClient

from pnp_server import bridge
from pnp_server.app import app

client = TestClient(app)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _result(spec=None):
    spec = spec or {
        "version": 1,
        "printer": "snapmaker u1",
        "use_trace_braid": False,
        "housing": "housing.stl",
        "tray": "generated",
        "tray_spacing": 3.0,
        "tray_origin": {"x": 0, "y": 0, "z": 0},
        "parts": [],
    }
    return bridge.SliceResult(
        gcode="G28\n",
        tray_stl=b"solid tray\nendsolid",
        spec=spec,
        offsets={"tray": [0.5, 1.0], "model": [0.5, 10.0]},
        duration_s=1.0,
        log_tail=["Stage 1", "Stage 2"],
        pipeline_version="test",
    )


def _post(fixture_dir, write_output=None):
    spec = json.loads((fixture_dir / "spec.json").read_text(encoding="utf-8"))
    files = [
        ("housing", ("housing.3mf", (fixture_dir / "housing.3mf").read_bytes(), "application/octet-stream")),
        ("meshes", ("part-2.stl", (fixture_dir / "part-2.stl").read_bytes(), "model/stl")),
    ]
    data = {
        "spec": json.dumps(spec),
        "options": json.dumps({"recompute_tamps": False}),
    }
    if write_output is not None:
        data["write_output"] = write_output
    return client.post("/api/slice", data=data, files=files)


# ---------------------------------------------------------------------------
# write_project_output: file content
# ---------------------------------------------------------------------------

def test_writes_all_expected_files(tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    result = _result()
    files = {"housing.stl": b"house", "part-0.stl": b"part0"}
    err = bridge.write_project_output(result, files, [])
    assert err is None
    out = tmp_path / "output"
    assert (out / "combined_output.gcode").read_text(encoding="utf-8") == "G28\n"
    assert (out / "slice_log.txt").read_text(encoding="utf-8") == "Stage 1\nStage 2"
    assert (out / "check.txt").read_text(encoding="utf-8") == "OK"
    spec_dir = out / "spec"
    assert json.loads((spec_dir / "spec.json").read_text(encoding="utf-8"))["version"] == 1
    assert (spec_dir / "tray.stl").read_bytes() == b"solid tray\nendsolid"
    assert (spec_dir / "housing.stl").read_bytes() == b"house"
    assert (spec_dir / "part-0.stl").read_bytes() == b"part0"


def test_writes_exactly_the_declared_files(tmp_path, monkeypatch):
    """No extra files are created beyond what files and tray.stl declare."""
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    files = {"housing.stl": b"h", "part-1.stl": b"p"}
    bridge.write_project_output(_result(), files, [])
    spec_dir = tmp_path / "output" / "spec"
    names = {p.name for p in spec_dir.iterdir()}
    assert names == {"spec.json", "tray.stl", "housing.stl", "part-1.stl"}
    out_names = {p.name for p in (tmp_path / "output").iterdir() if p.is_file()}
    assert out_names == {"combined_output.gcode", "slice_log.txt", "check.txt"}


def test_check_txt_is_ok_when_no_problems(tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    bridge.write_project_output(_result(), {"housing.stl": b""}, checks=[])
    text = (tmp_path / "output" / "check.txt").read_text(encoding="utf-8")
    assert text == "OK"


def test_check_txt_one_line_per_problem(tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    bridge.write_project_output(
        _result(), {"housing.stl": b""}, checks=["Problem one.", "Problem two."]
    )
    text = (tmp_path / "output" / "check.txt").read_text(encoding="utf-8")
    assert text == "Problem one.\nProblem two."


def test_clears_old_output_before_writing(tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    stale = tmp_path / "output" / "spec"
    stale.mkdir(parents=True)
    (stale / "stale.stl").write_bytes(b"old")
    bridge.write_project_output(_result(), {"housing.stl": b""}, checks=[])
    assert not (stale / "stale.stl").exists()


# ---------------------------------------------------------------------------
# write_project_output: locked-file error
# ---------------------------------------------------------------------------

def test_locked_file_returns_error_naming_it(tmp_path, monkeypatch):
    """When rmtree hits a locked file the function returns a sentence naming it."""
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    output = tmp_path / "output"
    output.mkdir()
    locked = output / "combined_output.gcode"
    locked.write_text("old", encoding="utf-8")

    locked_path_str = str(locked)

    def fake_rmtree(path, onerror=None, **kw):
        if onerror is not None:
            try:
                raise PermissionError(13, "Permission denied", locked_path_str)
            except PermissionError:
                onerror(os.unlink, locked_path_str, sys.exc_info())

    monkeypatch.setattr(shutil, "rmtree", fake_rmtree)
    err = bridge.write_project_output(_result(), {"housing.stl": b""}, checks=[])
    assert err is not None
    assert "combined_output.gcode" in err
    # The sentence must tell the user to close the file and try again.
    assert "Close it" in err or "close" in err.lower()


# ---------------------------------------------------------------------------
# /api/slice endpoint
# ---------------------------------------------------------------------------

def test_response_always_has_checks_field(fixture_dir, monkeypatch):
    monkeypatch.setattr(bridge, "slice_project", lambda spec, files: _result(spec))
    body = _post(fixture_dir).json()
    assert "checks" in body
    assert isinstance(body["checks"], list)
    assert body["write_error"] is None


def test_no_write_without_flag(fixture_dir, tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    monkeypatch.setattr(bridge, "slice_project", lambda spec, files: _result(spec))
    _post(fixture_dir)
    assert not (tmp_path / "output").exists()


def test_write_output_false_does_not_write(fixture_dir, tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    monkeypatch.setattr(bridge, "slice_project", lambda spec, files: _result(spec))
    response = _post(fixture_dir, write_output="false")
    assert response.status_code == 200
    assert not (tmp_path / "output").exists()


def test_write_output_true_writes_all_files(fixture_dir, tmp_path, monkeypatch):
    monkeypatch.setattr(bridge, "DESIGNER", tmp_path)
    monkeypatch.setattr(bridge, "slice_project", lambda spec, files: _result(spec))
    response = _post(fixture_dir, write_output="true")
    assert response.status_code == 200, response.text
    assert response.json()["write_error"] is None
    out = tmp_path / "output"
    assert (out / "combined_output.gcode").read_text(encoding="utf-8") == "G28\n"
    assert (out / "slice_log.txt").exists()
    assert (out / "check.txt").exists()
    assert (out / "spec" / "spec.json").exists()
    assert (out / "spec" / "tray.stl").exists()
    # housing.3mf and part-2.stl come from the fixture upload
    assert (out / "spec" / "housing.3mf").exists()
    assert (out / "spec" / "part-2.stl").exists()


def test_write_output_unknown_field_is_still_rejected(fixture_dir, monkeypatch):
    """Extra unknown fields still return 400 when combined with write_output."""
    monkeypatch.setattr(bridge, "slice_project", lambda spec, files: pytest.fail("bridge must not run"))
    spec = json.loads((fixture_dir / "spec.json").read_text(encoding="utf-8"))
    files = [("housing", ("housing.3mf", (fixture_dir / "housing.3mf").read_bytes(), "application/octet-stream"))]
    data = {"spec": json.dumps(spec), "write_output": "true", "evil_extra": "x"}
    response = client.post("/api/slice", data=data, files=files)
    assert response.status_code == 400
