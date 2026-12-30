"""Mesh measurements and the bed shift. STL and 3MF, no Rhino."""

import math
import os
import re
import zipfile


_BED_MIN_X = 0.5
_BED_MIN_Y = 1.0
_BED_MAX_X = 270.5
_BED_MAX_Y = 271.0
_XY_WORD = re.compile(r"([XxYy])(-?(?:\d+\.?\d*|\.\d+))")
_STL_VERTEX = re.compile(
    r"vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)"
)


def _vertices(path):
    lower = path.lower()
    if lower.endswith(".stl"):
        return _stl_vertices(path)
    return _3mf_vertices(path)


def _3mf_vertices(path):
    archive = zipfile.ZipFile(path)
    text = ""
    for name in archive.namelist():
        if name.endswith(".model"):
            text += archive.read(name).decode("utf-8", "replace")
    found = re.findall(r'vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"', text)
    return [(float(item[0]), float(item[1]), float(item[2])) for item in found]


def _stl_vertices(path):
    data = open(path, "rb").read()
    if data[:5].lower() == b"solid" and b"facet" in data[:4000].lower():
        text = data.decode("utf-8", "replace")
        found = _STL_VERTEX.findall(text)
        return [(float(item[0]), float(item[1]), float(item[2])) for item in found]
    if len(data) < 84:
        return []
    count = int.from_bytes(data[80:84], "little")
    verts = []
    offset = 84
    for _ in range(count):
        chunk = data[offset + 12:offset + 48]
        if len(chunk) < 36:
            break
        for index in range(0, 36, 12):
            import struct
            x, y, z = struct.unpack_from("<fff", chunk, index)
            verts.append((x, y, z))
        offset += 50
    return verts


def mesh_center(path):
    verts = _vertices(path)
    if not verts:
        return None
    xs = [item[0] for item in verts]
    ys = [item[1] for item in verts]
    return ((min(xs) + max(xs)) / 2.0, (min(ys) + max(ys)) / 2.0)


def mesh_bounds(path):
    verts = _vertices(path)
    if not verts:
        return None
    xs = [item[0] for item in verts]
    ys = [item[1] for item in verts]
    return (min(xs), min(ys), max(xs), max(ys))


def extrusion_center(path):
    xs = []
    ys = []
    in_object = False
    with open(path, "r", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if "; printing object" in line:
                in_object = True
                continue
            if "; stop printing object" in line:
                in_object = False
                continue
            if not in_object or not line.startswith("G1"):
                continue
            xm = re.search(r"\bX(-?(?:\d+\.?\d*|\.\d+))", line)
            ym = re.search(r"\bY(-?(?:\d+\.?\d*|\.\d+))", line)
            em = re.search(r"\bE(-?(?:\d+\.?\d*|\.\d+))", line)
            if xm and ym and em and float(em.group(1)) > 0:
                xs.append(float(xm.group(1)))
                ys.append(float(ym.group(1)))
    if len(xs) < 4:
        return None
    return ((min(xs) + max(xs)) / 2.0, (min(ys) + max(ys)) / 2.0)


def slicer_shift(mesh_path, gcode_path):
    mesh = mesh_center(mesh_path)
    printed = extrusion_center(gcode_path)
    if mesh is None or printed is None:
        return None
    return (printed[0] - mesh[0], printed[1] - mesh[1])


def _trace_footprint(part):
    start = part.get("line_from") or {}
    end = part.get("line_to") or {}
    try:
        x0, y0 = float(start["x"]), float(start["y"])
        x1, y1 = float(end["x"]), float(end["y"])
        half = float(part.get("width") or 0.0) / 2.0
    except (KeyError, TypeError, ValueError):
        return None
    return (min(x0, x1) - half, min(y0, y1) - half, max(x0, x1) + half, max(y0, y1) + half)


def _placed_footprint(part):
    """XY box of one spec part: a trace includes its width, a part its size, a plug its radius."""
    kind = part.get("type")
    if kind in ("trace_cloth", "trace_braid"):
        return _trace_footprint(part)
    place = part.get("place") or {}
    try:
        x, y = float(place["x"]), float(place["y"])
    except (KeyError, TypeError, ValueError):
        return None
    if kind == "plug":
        try:
            radius = float(part.get("radius") or 0.0)
        except (TypeError, ValueError):
            return None
        return (x - radius, y - radius, x + radius, y + radius)
    if kind in ("pcb", "print"):
        size = part.get("size") or {}
        try:
            half_x = float(size["x"]) / 2.0
            half_y = float(size["y"]) / 2.0
        except (KeyError, TypeError, ValueError):
            return None
        return (x - half_x, y - half_y, x + half_x, y + half_y)
    return None


def assembly_bounds(housing_bounds, parts):
    """The housing plus every trace and placed part. The gap is measured on this box.

    A trace drawn toward the tray sticks out of the housing. That end is the
    nearest point of the build, so the housing has to move until that end,
    not the box, is 10 mm clear of the tray.
    """
    boxes = []
    if housing_bounds:
        boxes.append(tuple(housing_bounds[:4]))
    for part in parts or []:
        box = _placed_footprint(part)
        if box:
            boxes.append(box)
    if not boxes:
        return None
    return (
        min(box[0] for box in boxes),
        min(box[1] for box in boxes),
        max(box[2] for box in boxes),
        max(box[3] for box in boxes),
    )


def housing_clearance(tray_bounds, model_bounds, gap=10.0):
    """How far to move the build in +Y so its nearest point clears the tray."""
    if not tray_bounds or not model_bounds:
        return 0.0
    x_apart = model_bounds[2] + gap <= tray_bounds[0] or tray_bounds[2] + gap <= model_bounds[0]
    if x_apart:
        return 0.0
    needed = tray_bounds[3] + gap - model_bounds[1]
    if needed > 0.0:
        return needed
    return 0.0


def shared_bed_shift(bounds):
    minx = min(item[0] for item in bounds)
    miny = min(item[1] for item in bounds)
    maxx = max(item[2] for item in bounds)
    maxy = max(item[3] for item in bounds)
    dx = _BED_MIN_X - minx if minx < _BED_MIN_X else 0.0
    dy = _BED_MIN_Y - miny if miny < _BED_MIN_Y else 0.0
    if maxx + dx > _BED_MAX_X:
        dx = _BED_MAX_X - maxx
    if maxy + dy > _BED_MAX_Y:
        dy = _BED_MAX_Y - maxy
    if minx + dx < _BED_MIN_X - 0.05 or miny + dy < _BED_MIN_Y - 0.05:
        return None
    if maxx + dx > _BED_MAX_X + 0.05 or maxy + dy > _BED_MAX_Y + 0.05:
        return None
    return (dx, dy)


def _shift_move_line(line, dx, dy):
    ending = ""
    body = line
    if body.endswith("\r\n"):
        body = body[:-2]
        ending = "\r\n"
    elif body.endswith("\n"):
        body = body[:-1]
        ending = "\n"
    if not re.match(r"[Gg]0*([0-3])(?!\d)", body.lstrip()):
        return line

    def repl(match):
        axis = match.group(1).upper()
        value = float(match.group(2)) + (dx if axis == "X" else dy)
        text = "{:.3f}".format(value).rstrip("0").rstrip(".")
        if text in ("", "-", "-0"):
            text = "0"
        return match.group(1) + text

    return _XY_WORD.sub(repl, body) + ending


def rewrite_bed_mesh(path, bounds, shift):
    minx = min(item[0] for item in bounds) + shift[0]
    miny = min(item[1] for item in bounds) + shift[1]
    maxx = max(item[2] for item in bounds) + shift[0]
    maxy = max(item[3] for item in bounds) + shift[1]
    pad = 2.0
    minx = max(_BED_MIN_X, minx - pad)
    miny = max(_BED_MIN_Y, miny - pad)
    maxx = min(_BED_MAX_X, maxx + pad)
    maxy = min(_BED_MAX_Y, maxy + pad)
    replacement = "mesh_min={:.3f},{:.3f} mesh_max={:.3f},{:.3f}".format(minx, miny, maxx, maxy)
    with open(path, "r", encoding="utf-8", errors="replace", newline="") as handle:
        lines = handle.readlines()
    found = False
    for index, line in enumerate(lines):
        if line.startswith("BED_MESH_CALIBRATE"):
            lines[index] = re.sub(
                r"mesh_min=[-\d.]+,[-\d.]+ mesh_max=[-\d.]+,[-\d.]+",
                replacement,
                line,
                count=1,
            )
            found = True
            break
    if not found:
        return
    with open(path, "w", encoding="utf-8", newline="") as handle:
        handle.writelines(lines)


_MOTION_WORD = re.compile(r"([XYIJ])(-?(?:\d+\.?\d*|\.\d+))")
_YAW_MARGIN = 0.4
# Share of the printed points that may lie outside the mesh before its turn is doubted.
_YAW_OUTSIDE = 0.01
# Another turn wins only when it leaves less than this part of those points outside.
_YAW_CLEARER = 0.75


def _fmt_num(value):
    text = "{:.3f}".format(value).rstrip("0").rstrip(".")
    if text in ("", "-", "-0"):
        return "0"
    return text


def _rotate_xy(x, y, angle, center):
    radians = math.radians(angle)
    cosine = math.cos(radians)
    sine = math.sin(radians)
    dx = x - center[0]
    dy = y - center[1]
    return (center[0] + cosine * dx - sine * dy, center[1] + sine * dx + cosine * dy)


def _layer_span(lines):
    start = next((i for i, line in enumerate(lines) if line.startswith(";LAYER_CHANGE")), None)
    if start is None:
        return None
    end = next((i for i in range(start, len(lines)) if lines[i].startswith(";TYPE:Custom")), len(lines))
    return start, end


def _layer_extrusions(lines):
    span = _layer_span(lines)
    if span is None:
        return []
    points = []
    x = y = None
    for line in lines[span[0]:span[1]]:
        body = line.split(";", 1)[0]
        if not re.match(r"\s*[Gg]0*([0-3])(?!\d)", body):
            continue
        words = {key: float(value) for key, value in _MOTION_WORD.findall(body)}
        if "X" in words:
            x = words["X"]
        if "Y" in words:
            y = words["Y"]
        extruding = re.search(r"\bE(-?(?:\d+\.?\d*|\.\d+))", body)
        if extruding and float(extruding.group(1)) > 0 and x is not None and y is not None and ("X" in words or "Y" in words):
            points.append((x, y))
    return points


def _sample(items, limit):
    if len(items) <= limit:
        return items
    step = len(items) / float(limit)
    return [items[int(i * step)] for i in range(limit)]


def yaw_to_mesh(mesh_path, gcode_path):
    """Degrees to turn the sliced toolpath about its centre so it sits on the mesh.

    Orca sometimes sets a wide tray down turned by a right angle. The later shift
    only slides the toolpath, so the plastic has to be turned back first. Zero
    means it already matches.
    """
    mesh_points = list({(round(item[0], 3), round(item[1], 3)) for item in _vertices(mesh_path)})
    centre = mesh_center(mesh_path)
    if len(mesh_points) < 3 or centre is None:
        return 0
    with open(gcode_path, "r", encoding="utf-8", errors="replace") as handle:
        printed = _layer_extrusions(handle.readlines())
    if len(printed) < 4:
        return 0
    printed_centre = (
        (min(item[0] for item in printed) + max(item[0] for item in printed)) / 2.0,
        (min(item[1] for item in printed) + max(item[1] for item in printed)) / 2.0,
    )
    mesh_points = _sample(mesh_points, 200)
    printed = _sample(printed, 800)

    def score(angle):
        moved = [_rotate_xy(item[0], item[1], angle, printed_centre) for item in printed]
        moved = [(item[0] - printed_centre[0] + centre[0], item[1] - printed_centre[1] + centre[1]) for item in moved]
        total = 0.0
        for vertex in mesh_points:
            best = min((vertex[0] - item[0]) ** 2 + (vertex[1] - item[1]) ** 2 for item in moved)
            total += best ** 0.5
        return total / len(mesh_points)

    scores = {angle: score(angle) for angle in (0, 90, 180, 270)}
    best = min(scores, key=scores.get)
    if best == 0 or not scores[best] + _YAW_MARGIN < scores[0]:
        best = 0
    # From above, a rectangle looks the same after half a turn. The layers tell which way round it is.
    others = [angle for angle in scores if angle != best]
    return _yaw_by_layers(mesh_path, gcode_path, best, others, printed_centre, centre)


def _printed_layers(gcode_path):
    """Points about 1 mm apart on the printed lines, by height."""
    with open(gcode_path, "r", encoding="utf-8", errors="replace") as handle:
        lines = handle.readlines()
    span = _layer_span(lines)
    layers = {}
    height = x = y = None
    for line in lines[span[0]:span[1]]:
        if line.startswith(";Z:"):
            height = float(line[3:])
            continue
        body = line.split(";", 1)[0]
        if not re.match(r"\s*[Gg]0*([0-3])(?!\d)", body):
            continue
        words = {key: float(value) for key, value in _MOTION_WORD.findall(body)}
        nx, ny = words.get("X", x), words.get("Y", y)
        extruding = re.search(r"\bE(-?(?:\d+\.?\d*|\.\d+))", body)
        if extruding and float(extruding.group(1)) > 0 and height is not None and None not in (x, y, nx, ny) and (nx, ny) != (x, y):
            steps = max(1, int(math.hypot(nx - x, ny - y)))
            layers.setdefault(height, []).extend((x + (nx - x) * (i + 0.5) / steps, y + (ny - y) * (i + 0.5) / steps) for i in range(steps))
        x, y = nx, ny
    return layers


def _section(triangles, height):
    cuts = []
    for triangle in triangles:
        cut = []
        for index in range(3):
            a, b = triangle[index], triangle[(index + 1) % 3]
            if (a[2] > height) != (b[2] > height):
                part = (height - a[2]) / (b[2] - a[2])
                cut.append((a[0] + part * (b[0] - a[0]), a[1] + part * (b[1] - a[1])))
        if len(cut) == 2:
            cuts.append(cut)
    return cuts


def _inside(x, y, cuts):
    crossings = 0
    for (ax, ay), (bx, by) in cuts:
        if (ay > y) != (by > y) and x < ax + (y - ay) / (by - ay) * (bx - ax):
            crossings += 1
    return crossings % 2 == 1


def _yaw_by_layers(mesh_path, gcode_path, chosen, others, printed_centre, centre):
    """Keeps `chosen` unless it puts plastic where the mesh has none and another turn does not."""
    if not mesh_path.lower().endswith(".stl"):
        return chosen
    corners = _vertices(mesh_path)
    triangles = [corners[i:i + 3] for i in range(0, len(corners) - 2, 3)]
    layers = _printed_layers(gcode_path)
    samples = []
    for height in _sample(sorted(layers), 12):
        cuts = _section(triangles, height - 0.1)
        if cuts:
            samples.append((cuts, _sample(layers[height], 300)))
    total = sum(len(points) for _, points in samples)
    if total == 0:
        return chosen

    def outside(angle):
        count = 0
        for cuts, points in samples:
            for item in points:
                x, y = _rotate_xy(item[0], item[1], angle, printed_centre)
                if not _inside(x - printed_centre[0] + centre[0], y - printed_centre[1] + centre[1], cuts):
                    count += 1
        return count / float(total)

    wrong = outside(chosen)
    if wrong < _YAW_OUTSIDE:
        return chosen
    shares = {angle: outside(angle) for angle in others}
    best = min(shares, key=shares.get)
    return best if shares[best] < wrong * _YAW_CLEARER else chosen


def _set_word(line, axis, value, present):
    text = axis + _fmt_num(value)
    if present:
        return re.sub(axis + r"-?(?:\d+\.?\d*|\.\d+)", text, line, count=1)
    return re.sub(r"^(\s*[Gg]\d+\.?\d*)", lambda match: match.group(1) + " " + text, line, count=1)


def _rotate_move_line(line, angle, center, position):
    ending = ""
    body = line
    if body.endswith("\r\n"):
        body = body[:-2]
        ending = "\r\n"
    elif body.endswith("\n"):
        body = body[:-1]
        ending = "\n"
    code = body.split(";", 1)[0]
    if not re.match(r"\s*[Gg]0*([0-3])(?!\d)", code):
        return line, position
    words = {key: float(value) for key, value in _MOTION_WORD.findall(code)}
    x = words.get("X", position[0])
    y = words.get("Y", position[1])
    moved = "X" in words or "Y" in words
    updated = (x, y) if x is not None and y is not None else position
    if not moved or x is None or y is None:
        return line, updated
    nx, ny = _rotate_xy(x, y, angle, center)
    body = _set_word(body, "X", nx, "X" in words)
    body = _set_word(body, "Y", ny, "Y" in words)
    if "I" in words or "J" in words:
        ix, iy = _rotate_xy(words.get("I", 0.0), words.get("J", 0.0), angle, (0.0, 0.0))
        if "I" in words:
            body = _set_word(body, "I", ix, True)
        if "J" in words:
            body = _set_word(body, "J", iy, True)
    return body + ending, updated


def straighten_sliced_mesh(mesh_path, gcode_path):
    """Turn Orca's toolpath back onto the mesh. Returns the degrees applied."""
    angle = yaw_to_mesh(mesh_path, gcode_path)
    if angle == 0:
        return 0
    with open(gcode_path, "r", encoding="utf-8", errors="replace") as handle:
        lines = handle.readlines()
    points = _layer_extrusions(lines)
    center = (
        (min(item[0] for item in points) + max(item[0] for item in points)) / 2.0,
        (min(item[1] for item in points) + max(item[1] for item in points)) / 2.0,
    )
    span = _layer_span(lines)
    position = (None, None)
    for index in range(span[0], span[1]):
        lines[index], position = _rotate_move_line(lines[index], angle, center, position)
    with open(gcode_path, "w", encoding="utf-8", newline="") as handle:
        handle.writelines(lines)
    print("Turned the sliced toolpath {0} degrees so it matches the mesh.".format(angle))
    return angle


def shift_layer_moves(path, shift):
    dx, dy = shift
    if abs(dx) < 0.01 and abs(dy) < 0.01:
        return
    with open(path, "r", encoding="utf-8", errors="replace", newline="") as handle:
        lines = handle.readlines()
    start = next((i for i, line in enumerate(lines) if line.startswith(";LAYER_CHANGE")), None)
    if start is None:
        raise RuntimeError("No layer marker in " + os.path.basename(path))
    end = next((i for i in range(start, len(lines)) if lines[i].startswith(";TYPE:Custom")), len(lines))
    for index in range(start, end):
        lines[index] = _shift_move_line(lines[index], dx, dy)
    with open(path, "w", encoding="utf-8", newline="") as handle:
        handle.writelines(lines)
