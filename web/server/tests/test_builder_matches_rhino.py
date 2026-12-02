"""The builder's version of the Rhino slice of 19 Nov 2026, cut and sliced, against the Rhino printer file.

web/app/src/builder/rhinoFixture.test.ts writes fixtures/rhino-2026-11-19/builder/.
"""
import json
from pathlib import Path

import pytest

from pipeline.geometry import mesh_bounds
from pnp_server import bridge
from pnp_server.gcode_check import check, compare
from pnp_server.pocket_api import _solid, cut

RHINO = Path(__file__).resolve().parents[2] / "fixtures" / "rhino-2026-11-19"
BUILDER = RHINO / "builder"

pytestmark = pytest.mark.skipif(not (BUILDER / "spec.json").is_file(), reason="Run the web tests first; they write the builder fixture.")


def cut_housing():
    cutters = [(p.name, p.read_bytes()) for p in sorted((BUILDER / "cutters").glob("*.stl"))]
    return cut([("housing.stl", (BUILDER / "housing.stl").read_bytes())], cutters)


def test_the_builder_cuts_the_same_housing_as_rhino():
    stl, before, after = cut_housing()
    rhino = _solid((RHINO / "housing.stl").read_bytes(), "housing.stl")
    assert before > after
    assert after == pytest.approx(rhino.volume(), rel=0.01)
    ours = _solid(stl, "cut.stl").bounding_box()
    theirs = rhino.bounding_box()
    assert ours == pytest.approx(theirs, abs=0.02)


@pytest.mark.skipif(not bridge.orca_path(), reason="Orca is not installed on this computer.")
def test_the_builder_slice_prints_what_the_rhino_slice_prints(tmp_path):
    spec = json.loads((BUILDER / "spec.json").read_text(encoding="utf-8"))
    housing, _before, _after = cut_housing()
    result = bridge.slice_project(spec, {"housing.stl": housing, "part-2.stl": (BUILDER / "part-2.stl").read_bytes()})

    (tmp_path / "tray.stl").write_bytes(result.tray_stl)
    (tmp_path / "housing.stl").write_bytes(housing)
    tray = mesh_bounds(str(tmp_path / "tray.stl"))
    house = mesh_bounds(str(tmp_path / "housing.stl"))
    assert check(result.spec, result.gcode, tray, house) == []

    rhino_gcode = (RHINO / "combined_output.gcode").read_text(encoding="utf-8", errors="replace")
    assert compare(rhino_gcode, result.gcode, tol=0.1) == []
