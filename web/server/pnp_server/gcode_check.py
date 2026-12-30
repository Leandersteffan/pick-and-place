"""Read a combined printer file back and check it against its spec.

check(spec, gcode, tray_bounds, housing_bounds) lists what is wrong:
  - one bare PAUSE, the tray printed before it and the housing after it, every extrusion on the bed;
  - the tray and the housing at least 10 mm apart, measured on their meshes where they were printed;
  - every part placed once, in spec order, at its pause layer, with its top inside the layer just printed,
    or deeper when it is a trace or via that waits for the part below it;
  - pick, place, tamps and prinjection at the spec point moved by one tray shift or one housing shift,
    which also has to match where the plastic of the tray and the housing went;
  - a trace that lies on a contact of a part is placed after that part;
  - the Z offsets and the cool temperature from pipeline.settings.

compare(a, b) lists the differences between two printer files of the same design: placements, layers,
temperatures, and every pick, place, tamp and hole, each measured from its own tray and housing.

Command line: py -3 -m pnp_server.gcode_check <spec folder> [gcode]
"""

import json
import os
import re
import sys

from pnp_server import bridge  # noqa: F401  (puts Designer/Scripts on sys.path)
from pipeline.geometry import assembly_bounds, mesh_bounds  # noqa: E402
from pipeline.settings import CONFIG, U1_WIPE_LOCATION  # noqa: E402

BED = (0.5, 1.0, 270.5, 271.0)
GAP_MM = 10.0
TOL = 0.01
PRINT_TOL = 0.6
_WORD = re.compile(r"([XYZEF])(-?\d*\.?\d+)")
_GROUP = re.compile(r"^;=== (?:Layer (\d+) Placement|Late Placement.*|Fallback Late Placement) ===")
_PLACING = re.compile(r"^;Placing (\w+) #(\d+)")
_TEMP = re.compile(r"^M10[49] S(\d+(?:\.\d+)?)")


def _words(line):
    return {key: float(value) for key, value in _WORD.findall(line.split(";", 1)[0])}


def _grow(box, x, y):
    if box is None:
        return [x, y, x, y]
    box[0] = min(box[0], x)
    box[1] = min(box[1], y)
    box[2] = max(box[2], x)
    box[3] = max(box[3], y)
    return box


def _is_wipe(x, y):
    wx, wy, _wz = U1_WIPE_LOCATION
    return x is not None and y is not None and abs(y - wy) < 0.01 and wx - 0.01 <= x <= wx + 30.01


class Placement(object):
    def __init__(self, kind, number, layer, printed_z, layers_before):
        self.kind = kind
        self.number = number
        self.layer = layer
        self.printed_z = printed_z
        self.layers_before = layers_before
        self.pick = None
        self.pick_z = None
        self.cool_temp = None
        self.place = None
        self.place_z = None
        self.tamps = []
        self.holes = []

    def __repr__(self):
        return "<{0} #{1} layer {2}>".format(self.kind, self.number, self.layer)


class Parsed(object):
    def __init__(self):
        self.pauses = 0
        self.tray_box = None
        self.housing_box = None
        self.tray_layers = 0
        self.housing_layers = 0
        self.housing_z = []
        self.placements = []
        self.off_bed = []
        self._group = (None, 0.0)


def parse(text):
    """Walk the file once. Positions are absolute, as the pipeline writes them."""
    out = Parsed()
    x = y = z = None
    after_pause = False
    in_layers = False
    in_group = False
    current = None
    phase = None
    hover_comment = False
    skip_next_xy = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line == "PAUSE":
            out.pauses += 1
            after_pause = True
            in_layers = False
            continue
        if line.startswith(";"):
            if line.startswith(";LAYER_CHANGE"):
                in_layers = True
                in_group = False
                current = None
                if after_pause:
                    out.housing_layers += 1
                else:
                    out.tray_layers += 1
                continue
            if line.startswith(";Z:"):
                in_group = False
                current = None
                if after_pause and in_layers:
                    out.housing_z.append(float(line[3:]))
                continue
            if line.startswith(";TYPE:"):
                in_group = False
                current = None
                continue
            group = _GROUP.match(line)
            if group:
                in_group = True
                layer = int(group.group(1)) if group.group(1) else None
                printed = out.housing_z[-1] if out.housing_z else 0.0
                out._group = (layer, printed)
                continue
            placing = _PLACING.match(line)
            if placing and in_group:
                layer, printed = out._group
                current = Placement(placing.group(1).lower(), int(placing.group(2)), layer, printed, out.housing_layers)
                out.placements.append(current)
                phase = None
                continue
            if current is not None:
                if line.startswith(";Pick Sequence"):
                    phase = "pick"
                elif line.startswith(";Cooling to grab"):
                    phase = "cool"
                elif line.startswith(";Place Sequence"):
                    phase = "place"
                elif line.startswith(";Hover dwell"):
                    hover_comment = True
                elif line.startswith(";Tamping"):
                    phase = "tamp"
                elif line.startswith(";Starting Prinjection"):
                    phase = "holes"
                elif line.startswith(";Side swipe"):
                    skip_next_xy = True
                elif line.startswith(";Nozzle Wipe") and phase not in ("holes",):
                    phase = "wipe" if phase not in ("pick", "place") else phase
            continue
        if line.startswith("M107") and phase == "holes":
            phase = None
            continue
        temp = _TEMP.match(line)
        if temp and current is not None and phase == "cool" and current.cool_temp is None:
            current.cool_temp = float(temp.group(1))
            continue
        if current is not None and phase == "place" and line.startswith("G4") and current.place is not None and current.place_z is None:
            if hover_comment:
                hover_comment = False
            else:
                current.place_z = z
            continue
        if not line.startswith(("G0", "G1", "G2", "G3")):
            continue
        w = _words(line)
        nx = w.get("X", x)
        ny = w.get("Y", y)
        nz = w.get("Z", z)
        moved_xy = ("X" in w or "Y" in w) and (nx != x or ny != y)
        if current is not None and moved_xy and "X" in w and "Y" in w and not _is_wipe(nx, ny):
            if phase == "pick" and current.pick is None:
                current.pick = (nx, ny)
            elif phase == "place" and current.place is None:
                current.place = (nx, ny)
            elif phase == "tamp":
                current.tamps.append([nx, ny, None])
            elif phase == "holes":
                if skip_next_xy:
                    skip_next_xy = False
                else:
                    current.holes.append([nx, ny, None])
        if current is not None and "Z" in w and not ("X" in w or "Y" in w):
            if phase == "pick":
                current.pick_z = nz
            elif phase == "tamp" and current.tamps:
                last = current.tamps[-1]
                last[2] = nz if last[2] is None else min(last[2], nz)
            elif phase == "holes" and current.holes:
                last = current.holes[-1]
                last[2] = nz if last[2] is None else min(last[2], nz)
        extruding = "E" in w and w["E"] > 0 and moved_xy
        if extruding and in_layers and not in_group and nx is not None and ny is not None:
            if after_pause:
                out.housing_box = _grow(out.housing_box, nx, ny)
            else:
                out.tray_box = _grow(out.tray_box, nx, ny)
            if not (BED[0] - 0.05 <= nx <= BED[2] + 0.05 and BED[1] - 0.05 <= ny <= BED[3] + 0.05):
                out.off_bed.append((nx, ny))
        x, y, z = nx, ny, nz
    return out


def _gap(a, b):
    dx = max(0.0, a[0] - b[2], b[0] - a[2])
    dy = max(0.0, a[1] - b[3], b[1] - a[3])
    return max(dx, dy)


def _moved(box, shift):
    return (box[0] + shift[0], box[1] + shift[1], box[2] + shift[0], box[3] + shift[1])


def _inside(box, x, y, margin=0.0):
    return box[0] - margin <= x <= box[2] + margin and box[1] - margin <= y <= box[3] + margin


def _contains(outer, inner, margin):
    return (
        inner[0] >= outer[0] - margin and inner[1] >= outer[1] - margin
        and inner[2] <= outer[2] + margin and inner[3] <= outer[3] + margin
    )


def _shift_from(pairs):
    """One shift that takes every spec point onto its gcode point, or None when they disagree."""
    if not pairs:
        return None, []
    sx = pairs[0][1][0] - pairs[0][0][0]
    sy = pairs[0][1][1] - pairs[0][0][1]
    bad = []
    for spec_pt, gcode_pt, label in pairs:
        if abs(gcode_pt[0] - spec_pt[0] - sx) > TOL or abs(gcode_pt[1] - spec_pt[1] - sy) > TOL:
            bad.append(label)
    return (sx, sy), bad


def _xy(point):
    return (float(point["x"]), float(point["y"]))


def _waits_for_a_part(part, index, parts):
    """True for a trace or via that goes in deeper than the printed height because a part below it goes in at that layer."""
    if part.get("type") not in ("trace_cloth", "trace_braid", "plug"):
        return False
    a, b = part.get("line_from") or part["place"], part.get("line_to") or part["place"]
    half = float(part.get("width") or 2 * float(part.get("radius", 0.0))) / 2
    box = (min(a["x"], b["x"]) - half, min(a["y"], b["y"]) - half, max(a["x"], b["x"]) + half, max(a["y"], b["y"]) + half)
    for other in parts:
        if other.get("type") not in ("pcb", "print") or other.get("pause_layer") != part.get("pause_layer"):
            continue
        low, size = other["bbox_min"], other["size"]
        if low["x"] < box[2] and low["x"] + size["x"] > box[0] and low["y"] < box[3] and low["y"] + size["y"] > box[1] and low["z"] < float(part["place"]["z"]):
            return True
    return False


def _traces_on(part, parts):
    """Indexes of the traces that touch a contact of this part: a type 3 tamp over one of its holes."""
    out = []
    for index, other in enumerate(parts):
        if other.get("type") not in ("trace_cloth", "trace_braid"):
            continue
        height = float(other.get("height", 0.2))
        for tamp in other.get("tamps") or []:
            if int(tamp.get("type", 0)) == 3 and any(
                abs(float(tamp["x"]) - float(hole["x"])) <= TOL
                and abs(float(tamp["y"]) - float(hole["y"])) <= TOL
                and -TOL <= float(tamp["z"]) - float(hole["z"]) <= height + 2 * TOL
                for hole in part.get("prinjection") or []
            ):
                out.append(index)
                break
    return out


def check(spec, gcode, tray_bounds, housing_bounds, gap=GAP_MM):
    """Everything that is wrong with this printer file, as sentences. Empty means it passed."""
    parsed = parse(gcode)
    errors = []
    if parsed.pauses != 1:
        errors.append("The file has {0} bare PAUSE lines. It needs exactly one, between the tray and the housing.".format(parsed.pauses))
    if parsed.tray_box is None:
        errors.append("Nothing of the tray is printed before the PAUSE.")
    if parsed.housing_box is None:
        errors.append("Nothing of the housing is printed after the PAUSE.")
    if parsed.off_bed:
        errors.append("{0} extrusions are off the bed, the first at {1}.".format(len(parsed.off_bed), parsed.off_bed[0]))

    parts = spec.get("parts") or []
    if len(parsed.placements) != len(parts):
        errors.append("The spec has {0} parts but the file places {1}.".format(len(parts), len(parsed.placements)))
    numbers = [p.number for p in parsed.placements]
    if sorted(numbers) != list(range(1, len(parsed.placements) + 1)) or len(set(numbers)) != len(numbers):
        errors.append("The placements are numbered {0}. Each part has to be placed once.".format(numbers))

    tray_pairs = []
    model_pairs = []
    by_number = {p.number: p for p in parsed.placements}
    for index, part in enumerate(parts):
        label = "part {0} ({1})".format(index + 1, part.get("type"))
        placed = by_number.get(index + 1)
        if placed is None:
            errors.append("{0} is never placed.".format(label))
            continue
        kind = part.get("type")
        cfg = CONFIG.get(kind, {})
        if placed.kind != kind:
            errors.append("{0} is placed as {1}.".format(label, placed.kind))
        layer = part.get("pause_layer")
        if layer is not None and placed.layer != int(layer):
            errors.append("{0} goes in at layer {1}, the spec says {2}.".format(label, placed.layer, layer))
        top = float(part["place"]["z"])
        waited = layer is not None and top < placed.printed_z and _waits_for_a_part(part, index, parts)
        if layer is not None and not waited and not (placed.printed_z - 0.2 - TOL <= top <= placed.printed_z + 0.05 + TOL):
            errors.append("{0} has its top at Z {1:.3f}, but the housing is printed to Z {2:.3f} when it goes in.".format(label, top, placed.printed_z))
        if placed.pick is None or placed.place is None:
            errors.append("{0} has no pick or no place move.".format(label))
            continue
        if "pick" not in part:
            errors.append("{0} has no pick point in the spec.".format(label))
            continue
        tray_pairs.append((_xy(part["pick"]), placed.pick, label + " pick"))
        model_pairs.append((_xy(part["place"]), placed.place, label + " place"))
        want = float(part["pick"]["z"]) + cfg.get("pick_z_offset", 0.0)
        if placed.pick_z is None or abs(placed.pick_z - want) > TOL:
            errors.append("{0} picks at Z {1}, it should be {2:.4f}.".format(label, placed.pick_z, want))
        want = top + cfg.get("place_z_offset", 0.0)
        if placed.place_z is None or abs(placed.place_z - want) > TOL:
            errors.append("{0} is placed at Z {1}, it should be {2:.4f}.".format(label, placed.place_z, want))
        if placed.cool_temp != cfg.get("pick_cool_temp"):
            errors.append("{0} cools to {1} before the pick, settings say {2}.".format(label, placed.cool_temp, cfg.get("pick_cool_temp")))
        slot = part.get("slot")
        if slot and not _inside((slot["x0"], slot["y0"], slot["x1"], slot["y1"]), *_xy(part["pick"])):
            errors.append("{0} picks outside its tray slot.".format(label))
        tamps = part.get("tamps") or []
        if len(placed.tamps) != len(tamps):
            errors.append("{0} has {1} tamps in the file and {2} in the spec.".format(label, len(placed.tamps), len(tamps)))
        else:
            for n, (spec_tamp, done) in enumerate(zip(tamps, placed.tamps)):
                model_pairs.append((_xy(spec_tamp), (done[0], done[1]), "{0} tamp {1}".format(label, n + 1)))
                depth = CONFIG["tamping"][int(spec_tamp.get("type", 0))]["depth_offset"]
                want = float(spec_tamp["z"]) - depth
                if done[2] is None or abs(done[2] - want) > TOL:
                    errors.append("{0} tamp {1} goes to Z {2}, it should be {3:.4f}.".format(label, n + 1, done[2], want))
        holes = (part.get("prinjection") or []) if kind == "pcb" else []
        if len(placed.holes) != len(holes):
            errors.append("{0} has {1} prinjection holes in the file and {2} in the spec.".format(label, len(placed.holes), len(holes)))
        else:
            inject = cfg.get("prinjection", {}).get("inject_z_offset", 0.0)
            for n, (spec_hole, done) in enumerate(zip(holes, placed.holes)):
                model_pairs.append((_xy(spec_hole), (done[0], done[1]), "{0} hole {1}".format(label, n + 1)))
                want = float(spec_hole["z"]) + inject
                if done[2] is None or abs(done[2] - want) > TOL:
                    errors.append("{0} hole {1} injects at Z {2}, it should be {3:.4f}.".format(label, n + 1, done[2], want))

    for index, part in enumerate(parts):
        if part.get("type") != "pcb":
            continue
        for other in _traces_on(part, parts):
            if index + 1 in numbers and other + 1 in numbers and numbers.index(other + 1) < numbers.index(index + 1):
                errors.append("part {0} is a trace on a contact of part {1}, but it is placed before that part.".format(other + 1, index + 1))

    tray_shift, bad = _shift_from(tray_pairs)
    for item in bad:
        errors.append("{0} is not moved by the same tray shift as the other picks.".format(item))
    model_shift, bad = _shift_from(model_pairs)
    for item in bad:
        errors.append("{0} is not moved by the same housing shift as the other places.".format(item))

    tray_at = _moved(tray_bounds, tray_shift) if tray_shift and tray_bounds else None
    housing_at = _moved(housing_bounds, model_shift) if model_shift and housing_bounds else None
    if tray_at and parsed.tray_box and not (_contains(tray_at, parsed.tray_box, 0.1) and _contains(parsed.tray_box, tray_at, PRINT_TOL)):
        errors.append("The picks are not where the tray was printed (tray mesh at {0}, plastic at {1}).".format(_r(tray_at), _r(parsed.tray_box)))
    if housing_at and parsed.housing_box and not (_contains(housing_at, parsed.housing_box, 0.1) and _contains(parsed.housing_box, housing_at, PRINT_TOL)):
        errors.append("The places are not where the housing was printed (housing mesh at {0}, plastic at {1}).".format(_r(housing_at), _r(parsed.housing_box)))
    if tray_at and housing_at:
        apart = _gap(tray_at, housing_at)
        if apart < gap - TOL:
            errors.append("The tray and the housing are {0:.2f} mm apart on the bed. They have to be at least {1:.0f} mm apart.".format(apart, gap))
        built = assembly_bounds(housing_bounds, parts)
        if built and model_shift:
            build_apart = _gap(tray_at, _moved(built, model_shift))
            if build_apart < gap - TOL and build_apart < apart - TOL:
                errors.append(
                    "A trace or a part comes within {0:.2f} mm of the tray. The nearest point of the build has to be at least {1:.0f} mm clear.".format(
                        build_apart, gap
                    )
                )
    elif parsed.tray_box and parsed.housing_box:
        apart = _gap(parsed.tray_box, parsed.housing_box)
        if apart < gap - PRINT_TOL:
            errors.append("The printed tray and housing are {0:.2f} mm apart.".format(apart))
    for index, part in enumerate(parts):
        placed = by_number.get(index + 1)
        if placed is None or placed.place is None or housing_at is None or tray_at is None:
            continue
        if not _inside(housing_at, *placed.place, margin=0.05):
            errors.append("part {0} is placed outside the housing.".format(index + 1))
        if placed.pick and not _inside(tray_at, *placed.pick, margin=0.05):
            errors.append("part {0} is picked outside the tray.".format(index + 1))
    return errors


def _r(box):
    return tuple(round(v, 2) for v in box)


def events(gcode):
    """The placements of a file, measured from where its tray and its housing were printed."""
    parsed = parse(gcode)
    tray0 = parsed.tray_box[:2] if parsed.tray_box else (0.0, 0.0)
    house0 = parsed.housing_box[:2] if parsed.housing_box else (0.0, 0.0)

    def rel(point, origin):
        return None if point is None else (point[0] - origin[0], point[1] - origin[1])

    out = []
    for p in parsed.placements:
        out.append({
            "kind": p.kind,
            "number": p.number,
            "layer": p.layer,
            "pick": rel(p.pick, tray0),
            "pick_z": p.pick_z,
            "cool_temp": p.cool_temp,
            "place": rel(p.place, house0),
            "place_z": p.place_z,
            "tamps": [(t[0] - house0[0], t[1] - house0[1], t[2]) for t in p.tamps],
            "holes": sorted((h[0] - house0[0], h[1] - house0[1], h[2]) for h in p.holes),
        })
    return parsed, out


def _close(a, b, tol):
    if a is None or b is None:
        return a is b
    if isinstance(a, (int, float)):
        return abs(a - b) <= tol
    return len(a) == len(b) and all(_close(x, y, tol) for x, y in zip(a, b))


def compare(gcode_a, gcode_b, tol=0.05):
    """Differences between two files of one design, as sentences. Empty means they do the same thing."""
    pa, ea = events(gcode_a)
    pb, eb = events(gcode_b)
    diffs = []
    if pa.tray_layers != pb.tray_layers:
        diffs.append("Tray layers: {0} and {1}.".format(pa.tray_layers, pb.tray_layers))
    if pa.housing_layers != pb.housing_layers:
        diffs.append("Housing layers: {0} and {1}.".format(pa.housing_layers, pb.housing_layers))
    for name, box_a, box_b in (("tray", pa.tray_box, pb.tray_box), ("housing", pa.housing_box, pb.housing_box)):
        if box_a and box_b:
            size_a = (box_a[2] - box_a[0], box_a[3] - box_a[1])
            size_b = (box_b[2] - box_b[0], box_b[3] - box_b[1])
            if not _close(size_a, size_b, tol * 2):
                diffs.append("The printed {0} is {1} mm in one file and {2} mm in the other.".format(name, _r(size_a), _r(size_b)))
    if len(ea) != len(eb):
        diffs.append("{0} placements and {1} placements.".format(len(ea), len(eb)))
    for a, b in zip(ea, eb):
        label = "Placement {0}".format(a["number"])
        for key in ("kind", "number", "layer", "cool_temp"):
            if a[key] != b[key]:
                diffs.append("{0}: {1} is {2} and {3}.".format(label, key, a[key], b[key]))
        for key in ("pick", "pick_z", "place", "place_z", "tamps", "holes"):
            if not _close(a[key], b[key], tol):
                diffs.append("{0}: {1} is {2} and {3}.".format(label, key, a[key], b[key]))
    return diffs


def check_folder(spec_dir, gcode_path=None):
    with open(os.path.join(spec_dir, "spec.json"), encoding="utf-8") as handle:
        spec = json.load(handle)
    gcode_path = gcode_path or os.path.join(os.path.dirname(os.path.abspath(spec_dir)), "combined_output.gcode")
    with open(gcode_path, encoding="utf-8", errors="replace") as handle:
        gcode = handle.read()
    tray = mesh_bounds(os.path.join(spec_dir, "tray.stl"))
    housing = mesh_bounds(os.path.join(spec_dir, spec.get("housing") or "housing.3mf"))
    return check(spec, gcode, tray, housing)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    problems = check_folder(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
    for problem in problems:
        print("FAIL " + problem)
    print("OK" if not problems else "{0} problem(s)".format(len(problems)))
    sys.exit(1 if problems else 0)
