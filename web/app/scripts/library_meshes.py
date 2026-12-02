"""Write the builder's part meshes from resources/Components.

Run from web/app with the Python that has rhino3dm:  py -3 scripts/library_meshes.py

Each part is settled like the Rhino window settles an import: the bounding box
of the whole file goes to Z=0 at its bottom and to the origin at its centre.
The mesh is the body on the Part, Parts or PLA layer, taken from the render
meshes saved in the file. A body without a saved mesh is drawn as its box.
boxes.json is the tight box of that mesh. rhino3dm's own bounding box of a
Brep is loose, so the box comes from the mesh. {name}-subtract.stl is the
solid on the Subtract layer, the pocket that Slice cuts out of the housing.
"""

import json
import os
import struct

import rhino3dm

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", "..", ".."))
COMPONENTS = os.path.join(ROOT, "resources", "Components")
OUT = os.path.join(HERE, "..", "src", "builder", "meshes")

PARTS = (
    ("Sequin", "Sequin.3dm"),
    ("Xiao", "Xiao.3dm"),
    ("WS2812b", "WS2812b.3dm"),
    ("Flora", "FloraPixel.3dm"),
    ("CR2032", "CR2032.3dm"),
)
BODY_LAYERS = ("Part", "Parts", "PLA")


def layer_name(model, obj):
    index = obj.Attributes.LayerIndex
    if 0 <= index < len(model.Layers):
        return model.Layers[index].Name
    return ""


def top_level(model):
    members = set()
    for idef in model.InstanceDefinitions:
        for item in idef.GetObjectIds():
            members.add(str(item))
    return [obj for obj in model.Objects if str(obj.Attributes.Id) not in members and obj.Geometry is not None]


def settle_shift(objects):
    boxes = []
    for obj in objects:
        if isinstance(obj.Geometry, rhino3dm.Point):
            continue
        box = obj.Geometry.GetBoundingBox()
        boxes.append((box.Min.X, box.Min.Y, box.Min.Z, box.Max.X, box.Max.Y, box.Max.Z))
    min_x = min(b[0] for b in boxes)
    min_y = min(b[1] for b in boxes)
    min_z = min(b[2] for b in boxes)
    max_x = max(b[3] for b in boxes)
    max_y = max(b[4] for b in boxes)
    return -(min_x + max_x) / 2.0, -(min_y + max_y) / 2.0, -min_z


def mesh_triangles(mesh):
    vertices = mesh.Vertices
    out = []
    for index in range(len(mesh.Faces)):
        face = mesh.Faces[index]
        a, b, c, d = face[0], face[1], face[2], face[3]
        out.append((vertices[a], vertices[b], vertices[c]))
        if d != c:
            out.append((vertices[a], vertices[c], vertices[d]))
    return out


def box_triangles(box):
    x0, y0, z0 = box.Min.X, box.Min.Y, box.Min.Z
    x1, y1, z1 = box.Max.X, box.Max.Y, box.Max.Z
    p = [
        (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
    ]
    quads = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))
    out = []
    for a, b, c, d in quads:
        out.append((p[a], p[b], p[c]))
        out.append((p[a], p[c], p[d]))
    return out


def body_triangles(geometry):
    if isinstance(geometry, rhino3dm.Extrusion):
        mesh = geometry.GetMesh(rhino3dm.MeshType.Any)
        return mesh_triangles(mesh) if mesh else box_triangles(geometry.GetBoundingBox())
    if isinstance(geometry, rhino3dm.Brep):
        out = []
        for face in geometry.Faces:
            mesh = face.GetMesh(rhino3dm.MeshType.Any)
            if mesh:
                out.extend(mesh_triangles(mesh))
        return out if out else box_triangles(geometry.GetBoundingBox())
    if isinstance(geometry, rhino3dm.Mesh):
        return mesh_triangles(geometry)
    return []


def point(value):
    if hasattr(value, "X"):
        return value.X, value.Y, value.Z
    return value


def write_stl(path, triangles, shift):
    dx, dy, dz = shift
    with open(path, "wb") as handle:
        handle.write(b"pnp-web builder part".ljust(80, b" "))
        handle.write(struct.pack("<I", len(triangles)))
        for tri in triangles:
            corners = [point(item) for item in tri]
            handle.write(struct.pack("<3f", 0.0, 0.0, 0.0))
            for x, y, z in corners:
                handle.write(struct.pack("<3f", x + dx, y + dy, z + dz))
            handle.write(struct.pack("<H", 0))


def bounds(triangles, shift):
    dx, dy, dz = shift
    corners = [point(item) for tri in triangles for item in tri]
    xs = [c[0] + dx for c in corners]
    ys = [c[1] + dy for c in corners]
    zs = [c[2] + dz for c in corners]
    return [round(v, 4) for v in (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))]


def main():
    os.makedirs(OUT, exist_ok=True)
    boxes = {}
    for label, filename in PARTS:
        model = rhino3dm.File3dm.Read(os.path.join(COMPONENTS, filename))
        objects = top_level(model)
        shift = settle_shift(objects)
        triangles = []
        for obj in objects:
            if layer_name(model, obj) in BODY_LAYERS and not isinstance(obj.Geometry, rhino3dm.Point):
                triangles.extend(body_triangles(obj.Geometry))
        path = os.path.join(OUT, label + ".stl")
        write_stl(path, triangles, shift)
        boxes[label] = bounds(triangles, shift)
        print("{0}: {1} triangles, box {2}".format(label, len(triangles), boxes[label]))
        cutter = []
        for obj in objects:
            if layer_name(model, obj) == "Subtract" and not isinstance(obj.Geometry, (rhino3dm.Point, rhino3dm.Curve)):
                cutter.extend(body_triangles(obj.Geometry))
        if not cutter:
            raise SystemExit("{0} has no solid on the Subtract layer.".format(filename))
        write_stl(os.path.join(OUT, label + "-subtract.stl"), cutter, shift)
        print("  subtract: {0} triangles, box {1}".format(len(cutter), bounds(cutter, shift)))
    with open(os.path.join(OUT, "boxes.json"), "w", encoding="utf-8", newline="\n") as handle:
        json.dump(boxes, handle, indent=2)
        handle.write("\n")


if __name__ == "__main__":
    main()
