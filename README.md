# Pick and place

The printer builds an object that is already assembled. It prints a housing, pauses, picks up a trace or a component, and places it into the housing while the part is still being printed.

Rhino is where you design. Pressing Slice writes one printer file. The tray and the slicing happen in Python, outside Grasshopper.

## Set up this computer

You need Rhino 8 with Grasshopper, Python 3, and [OrcaSlicer](https://github.com/SoftFever/OrcaSlicer).

Install the tray library for that Python:

```text
python -m pip install manifold3d
```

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

The printer name defaults to `snapmaker u1` when that input is empty. That is the printer this project is set up for.

## Look at a finished print

`web/` is a local page for a printer file that already exists. It shows the housing, the tray, and the toolpath.

```text
cd web/app
npm install
npm run dev
```

Open http://127.0.0.1:5173 and press **Load demo**.

Slicing again from that page needs a second terminal:

```text
cd web/server
py -3 -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765
```

Without that server the page still shows the print.

The builder inside that page produces the same output files as Rhino Slice. After a successful Slice from the builder, `output/combined_output.gcode`, `output/slice_log.txt`, `output/check.txt`, and the files under `output/spec/` are replaced. The Regenerate button in the viewer does not write to `output/`.

## The Rhino window

Open `plugin/print_in_place.py`. That file is the window. In Rhino 8, run `ScriptEditor`, open it, and press Run. Grasshopper stays closed. It is not an installed package, and it does not use the old Human UI window.

The window builds a housing, cloth traces, and a part such as the sequin. Generate tray builds the tray on its own layer and leaves the housing where you drew it. Press it again after you add traces or parts, and the previous tray is replaced. Remove tray deletes that mesh and does not move the housing. Slice writes `output/combined_output.gcode`. It cuts the trace grooves and the Subtract solids out of the housing, then runs the same pipeline as the Grasshopper button. In that printer file the housing is the part that moves, so the gap stays 10 mm. It does not send a print. This path is in good shape for that part. The printer is the Snapmaker U1.

You still need `machine.json`, filled in above. On a Mac, `platform` is `mac`, and the three paths are the files on that Mac.

## Where the rest of the detail is

[docs/PROJECT.md](docs/PROJECT.md) is the full description: the tray, the temperatures, the spec, and the files. This page is only the setup.

## Credit

The designer is Oliver's. The first printed part, tag `v1`, was built entirely in Grasshopper. The tray and the printer file now live in Python. HCI seminar at HPI.
