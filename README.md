# Pick and place

The printer builds an object that is already assembled. It prints a housing, pauses, picks up a trace or a component, and places it into the housing while the part is still being printed.

Rhino is where you design. Pressing Slice writes one printer file. The tray and the slicing happen in Python, outside Grasshopper.

## Set up this computer

You need Rhino 8 with Grasshopper, Python 3, and [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer).

Install the tray library for that Python:

```text
python -m pip install manifold3d
```

The web server and the tests run in a separate virtual environment. Create it once from the project root. On Windows:

```text
py -3 -m venv .venv
.venv\Scripts\activate
pip install -r web/server/requirements-dev.txt
```

On a Mac:

```text
python3 -m venv .venv
source .venv/bin/activate
pip install -r web/server/requirements-dev.txt
```

UV was considered as the package manager and set aside for a later look.

Copy `machine.example.json` to `machine.json` in this folder, next to `Scripts`. Fill in the four lines:

| Line | What to put |
| --- | --- |
| `platform` | `windows` on Windows, `mac` on a Mac. It has to match this computer. |
| `python` | The Python program, the one that has `manifold3d`. |
| `orca` | The OrcaSlicer program. |
| `orca_machine` | Orca's Snapmaker U1 machine profile, the file that came with Orca. |

`machine.json` stays on your computer. It is not part of the git history. The three paths have to be files that exist. Nothing searches the install folders for you.

## Slice

Open `Designer export life.gh`.

The housing has to be one closed solid on the layer `Default`. A box left on `Traces` makes Slice clear `output/` and stop. Parts you place, and the traces, stay off `Default`.

Press Slice. The printer file is `output/combined_output.gcode`.

The printer name defaults to `snapmaker u1` when that input is empty. That is the printer this project is set up for. On that printer, a wipe this program inserts calls the printer's own nozzle clean, then the idle move, then `G90`, then one move that names X and Y. It does not travel to the right-hand spot at X 220 Y 15. Orca's start is copied unchanged.

## Look at a finished print

`web/` is a local page for a printer file that already exists. It shows the housing, the tray, and the toolpath.

```text
cd web/app
npm install
npm run dev
```

Open http://127.0.0.1:5173 and press **Load demo**.

Slicing again from that page needs a second terminal. From `web/server`, on Windows:

```text
.venv\Scripts\python.exe -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765
```

On a Mac:

```text
.venv/bin/python -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765
```

`machine.json` is unchanged. Its python line can later point at `.venv\Scripts\python.exe` on Windows or `.venv/bin/python` on a Mac, and until then Rhino keeps the Python it has.

Without that server the page still shows the print.

The builder inside that page produces the same output files as Rhino Slice. Both the builder and Make module place many bodies, where a body is a box with a corner radius. They show each body's exact position and size as editable fields, move a body by typed millimetres including Z, group bodies so they move together, and round a body by its corner radius. The main builder unions its bodies into the one housing. A part marked as housing on the right joins that solid: Slice prints its mesh and cuts the traces and the other parts out of it, and does not pick it up. Make module settles its bodies together and unions two or more, or any rounded one, into the saved part. Make module draws a new part, saves it in the browser, and places it like the built-in parts. Export and Import part move that part as one JSON file. After a successful Slice from the builder, `output/combined_output.gcode`, `output/slice_log.txt`, `output/check.txt`, and the files under `output/spec/` are replaced. The Regenerate button in the viewer does not write to `output/`.

## The Rhino window

Open `plugin/print_in_place.py`. That file is the window. In Rhino 8, run `ScriptEditor`, open it, and press Run. Grasshopper stays closed. It is not an installed package, and it does not use the old Human UI window.

The window builds a housing, cloth traces, and a part such as the sequin. Generate tray builds the tray on its own layer and leaves the housing where you drew it. Press it again after you add traces or parts, and the previous tray is replaced. Remove tray deletes that mesh and does not move the housing. Slice writes `output/combined_output.gcode`. It cuts the trace grooves and the Subtract solids out of the housing, then runs the same pipeline as the Grasshopper button. In that printer file the housing is the part that moves, so the nearest point of the build stays 10 mm clear of the tray. The footprint is the housing plus every trace and every placed part. It does not send a print. This path is in good shape for that part. The printer is the Snapmaker U1.

You still need `machine.json`, filled in above. On a Mac, `platform` is `mac`, and the three paths are the files on that Mac.

## Where the rest of the detail is

[docs/PROJECT.md](docs/PROJECT.md) is the full description: the tray, the temperatures, the spec, and the files. This page is only the setup.

## Credit

The designer is Oliver's. The first printed part, tag `v1`, was built entirely in Grasshopper. The tray and the printer file now live in Python. HCI seminar at HPI.
