"""POST /api/tray: the real tray for a Spec, for Generate tray in the builder.

Fields: `spec` (JSON text), `housing_bounds` (JSON [x0, y0, x1, y1], optional), `meshes` (part-N.stl files).
Answers { tray_stl_b64, clearance }. `clearance` is how far the housing is from 10 mm clear of the
tray in +Y, from pipeline.geometry.housing_clearance. The builder moves the tray preview by -clearance
and leaves the housing where it was drawn, like Generate tray in the Rhino window.
"""

import base64
import json
import re
import tempfile
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from pnp_server import bridge
from pipeline.geometry import housing_clearance, mesh_bounds  # noqa: E402
from pipeline.traygen import write_tray  # noqa: E402

router = APIRouter()

MESH_NAME = re.compile(r"^part-\d+\.stl$")
GAP_MM = 10.0


def build_tray(spec, files, bounds):
    bridge.TMP_ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=bridge.TMP_PREFIX, dir=bridge.TMP_ROOT) as tmp:
        folder = Path(tmp)
        for name, raw in files.items():
            (folder / name).write_bytes(raw)
        stl = folder / "tray.stl"
        write_tray(spec, str(stl))
        clearance = housing_clearance(mesh_bounds(str(stl)), bounds, GAP_MM) if bounds else 0.0
        return stl.read_bytes(), clearance


@router.post("/api/tray")
async def tray_endpoint(request: Request):
    try:
        form = await request.form()
    except Exception as error:
        return JSONResponse(status_code=400, content={"detail": "request must be multipart/form-data: {0}".format(error)})
    try:
        try:
            spec = json.loads(form.get("spec") or "")
            raw_bounds = form.get("housing_bounds")
            bounds = tuple(float(v) for v in json.loads(raw_bounds)) if raw_bounds else None
        except (TypeError, ValueError):
            return JSONResponse(status_code=400, content={"detail": "spec and housing_bounds must be JSON."})
        if bounds is not None and len(bounds) != 4:
            return JSONResponse(status_code=400, content={"detail": "housing_bounds must be [x0, y0, x1, y1]."})
        files = {}
        for upload in form.getlist("meshes"):
            name = getattr(upload, "filename", "") or ""
            if not isinstance(upload, UploadFile) or not MESH_NAME.match(name):
                return JSONResponse(status_code=400, content={"detail": "mesh file name {0!r} must match part-N.stl".format(name)})
            files[name] = await upload.read()
        try:
            stl, clearance = await run_in_threadpool(build_tray, spec, files, bounds)
        except RuntimeError as error:
            return JSONResponse(status_code=422, content={"detail": str(error)})
    finally:
        await form.close()
    return {"tray_stl_b64": base64.b64encode(stl).decode("ascii"), "clearance": round(clearance, 4)}
