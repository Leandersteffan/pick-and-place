"""POST /api/pocket: the housing minus its pockets, as the Rhino window cuts it before Slice.

Fields: `housing` (one or more STL files, joined into one housing), `cutters` (repeated STL files).
Each cutter is scaled by 1.001 about its own bounding-box centre, like the Rhino window.
Answers { housing_stl_b64, volume_before, volume_after }. 400 bad upload, 422 when a mesh is not
a closed solid or the housing did not get smaller.

POST /api/open: a part filled up to its top, so its pocket is open from above. Field: `mesh`.
Answers { opened, mesh_stl_b64 }. `opened` is false, without a mesh, when the part is nowhere wider
below than above. The pocket cut itself does not change.
"""

import base64
import math
import struct

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from manifold3d import Manifold, OpType
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile

from pnp_server import bridge  # noqa: F401  (puts Designer/Scripts on sys.path)
from pipeline.traygen import _mesh_from_triangles, _solid_from_mesh  # noqa: E402  (read-only reuse)

router = APIRouter()

MAX_BYTES = 50 * 1024 * 1024
ENLARGE = 1.001
LAYER = 0.2


class PocketError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def _triangles(raw, name):
    if len(raw) < 84:
        raise PocketError(400, "{0} is not a binary STL.".format(name))
    count = struct.unpack_from("<I", raw, 80)[0]
    if 84 + count * 50 > len(raw):
        raise PocketError(400, "{0} is shorter than its triangle count.".format(name))
    out = []
    for index in range(count):
        numbers = struct.unpack_from("<12f", raw, 84 + index * 50)
        out.append([numbers[3:6], numbers[6:9], numbers[9:12]])
    if not out:
        raise PocketError(400, "{0} has no triangles.".format(name))
    return out


def _solid(raw, name):
    try:
        return _solid_from_mesh(_mesh_from_triangles(_triangles(raw, name)))
    except RuntimeError as error:
        raise PocketError(422, "{0} is not a closed solid: {1}".format(name, error)) from error


def _enlarged(solid):
    low, high = solid.bounding_box()[:3], solid.bounding_box()[3:]
    centre = [(a + b) / 2.0 for a, b in zip(low, high)]
    return solid.translate([-c for c in centre]).scale([ENLARGE] * 3).translate(centre)


def _binary_stl(solid):
    mesh = solid.to_mesh()
    verts = mesh.vert_properties
    faces = mesh.tri_verts
    out = bytearray(b"pnp-web pocket cut".ljust(80, b" "))
    out += struct.pack("<I", len(faces))
    for face in faces:
        a, b, c = (verts[int(i)] for i in face)
        ux, uy, uz = float(b[0] - a[0]), float(b[1] - a[1]), float(b[2] - a[2])
        vx, vy, vz = float(c[0] - a[0]), float(c[1] - a[1]), float(c[2] - a[2])
        out += struct.pack("<3f", uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        for point in (a, b, c):
            out += struct.pack("<3f", float(point[0]), float(point[1]), float(point[2]))
        out += struct.pack("<H", 0)
    return bytes(out)


def union(meshes):
    """meshes is a list of (name, bytes). Returns the one closed solid as STL bytes."""
    body = None
    for name, raw in meshes:
        solid = _solid(raw, name)
        body = solid if body is None else body + solid
    if body is None or body.is_empty():
        raise PocketError(422, "There was nothing to union.")
    return _binary_stl(body)


def cut(housings, cutters):
    """housings and cutters are lists of (name, bytes). Returns (stl bytes, volume before, volume after)."""
    body = None
    for name, raw in housings:
        solid = _solid(raw, name)
        body = solid if body is None else body + solid
    before = body.volume()
    for name, raw in cutters:
        body = body - _enlarged(_solid(raw, name))
    after = body.volume()
    if body.is_empty():
        raise PocketError(422, "Nothing of the housing is left after the pockets are cut.")
    if after >= before - 0.01:
        raise PocketError(422, "The housing was not reduced. The pockets were not cut. The housing has to cover the parts and the traces.")
    return _binary_stl(body), before, after


def opened(name, raw, layer=LAYER):
    """The part plus the space above its lower rims, as STL bytes, or None when there is no such space.

    Per printed layer it takes the outline of everything of the part that is lower, and lifts it
    through that layer.
    """
    solid = _solid(raw, name)
    bounds = solid.bounding_box()
    bottom, top = bounds[2], bounds[5]
    steps = int(math.ceil((top - bottom) / layer - 1e-6))
    pieces = [solid]
    for step in range(1, steps):
        z = bottom + step * layer
        lower = solid.trim_by_plane((0.0, 0.0, -1.0), -(z + 1e-4))
        if lower.is_empty():
            continue
        pieces.append(lower.project().extrude(min(layer, top - z) + 1e-4).translate((0.0, 0.0, z - 1e-4)))
    body = Manifold.batch_boolean(pieces, OpType.Add)
    body = body.trim_by_plane((0.0, 0.0, -1.0), -top)
    if body.volume() - solid.volume() < 0.01 * solid.volume():
        return None
    return _binary_stl(body)


async def _files(form, field):
    out = []
    for upload in form.getlist(field):
        if not isinstance(upload, UploadFile):
            raise PocketError(400, "field '{0}' must contain files only".format(field))
        raw = await upload.read()
        if len(raw) > MAX_BYTES:
            raise PocketError(400, "{0} is larger than 50 MB".format(upload.filename))
        out.append((upload.filename or field, raw))
    return out


@router.post("/api/pocket")
async def pocket_endpoint(request: Request):
    try:
        form = await request.form()
    except Exception as error:
        return JSONResponse(status_code=400, content={"detail": "request must be multipart/form-data: {0}".format(error)})
    try:
        housings = await _files(form, "housing")
        cutters = await _files(form, "cutters")
        if not housings:
            raise PocketError(400, "Upload at least one housing.")
        if not cutters:
            raise PocketError(400, "There is nothing to cut out of the housing.")
        stl, before, after = await run_in_threadpool(cut, housings, cutters)
    except PocketError as error:
        return JSONResponse(status_code=error.status, content={"detail": error.message})
    finally:
        await form.close()
    return {
        "housing_stl_b64": base64.b64encode(stl).decode("ascii"),
        "volume_before": round(before, 4),
        "volume_after": round(after, 4),
    }


@router.post("/api/union")
async def union_endpoint(request: Request):
    try:
        form = await request.form()
    except Exception as error:
        return JSONResponse(status_code=400, content={"detail": "request must be multipart/form-data: {0}".format(error)})
    try:
        meshes = await _files(form, "meshes")
        if not meshes:
            raise PocketError(400, "Upload at least one mesh.")
        stl = await run_in_threadpool(union, meshes)
    except PocketError as error:
        return JSONResponse(status_code=error.status, content={"detail": error.message})
    finally:
        await form.close()
    return {"mesh_stl_b64": base64.b64encode(stl).decode("ascii")}


@router.post("/api/open")
async def open_endpoint(request: Request):
    try:
        form = await request.form()
    except Exception as error:
        return JSONResponse(status_code=400, content={"detail": "request must be multipart/form-data: {0}".format(error)})
    try:
        meshes = await _files(form, "mesh")
        if len(meshes) != 1:
            raise PocketError(400, "Upload one mesh.")
        stl = await run_in_threadpool(opened, *meshes[0])
    except PocketError as error:
        return JSONResponse(status_code=error.status, content={"detail": error.message})
    finally:
        await form.close()
    if stl is None:
        return {"opened": False}
    return {"opened": True, "mesh_stl_b64": base64.b64encode(stl).decode("ascii")}
