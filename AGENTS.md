# Pick and place, as of 2 Dec 2026

The full handbook is `docs/PROJECT.md`. Read it before changing code. This file is the short list of rules, and the same text is the always-on Cursor rule `HCI 26 27\.cursor\rules\pick-and-place.mdc`, next to this workspace, outside the git repo. When Slice, the tray, the spec, the printer file, or the repositories change, update `docs/PROJECT.md`, `README.md`, and this file in the same piece of work.

Editing this file does not put anyone on GitHub. A contributor appears only when a commit records them as author, committer, or `Co-authored-by`. The author and committer of every commit are Leander Steffan `<lenniekeris@gmail.com>`. Never add `Co-authored-by: Cursor`, `cursoragent`, or `cursoragent@cursor.com`. A shell command whose text contains `git commit` can have that line appended before git runs. Create a commit with `git commit-tree` through Python, the message on stdin, and those author and committer variables set in the process. Read the new commit object before pushing. Make no commit unless asked.

## What this is

The printer builds an object that is already assembled. It prints a housing, pauses, picks traces and components off a tray, and places them into the housing. A trace and an LED are different moves. The successful glowing print was made when tray, slicing, and the printer file all still lived inside Grasshopper. That state is tag `v1`.

Rhino still designs the part. The tray, the slicing, and the one printer file are built by `Scripts/pipeline`. A local page under `web/` loads a finished project, including `combined_output.gcode`, and shows the housing, the tray, and the toolpath. The page was added in `32af4c1`. Current `main` includes the pocket cut, on top of the window in `b58037e`. No new tag. Open `plugin/print_in_place.py`. It does not replace Rhino, and it does not send a print. The page also has a builder, described under The browser builder. From `web/app`, run `npm install` and `npm run dev`, open http://127.0.0.1:5173, and press Load demo. The demo is `web/fixtures/demo-v1/`. Regenerating a slice from that page needs a second process, from `web/server`. On Windows: `.venv\Scripts\python.exe -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765`. On a Mac: `.venv/bin/python -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765`. The page still shows the print when that server is down. The spec contract is still `spec.json`. The schema that describes that file as Slice writes it today is `web/schema/spec.v1.schema.json`. Do not rename or remove spec fields.

## Folders and repositories

| Place | What it is |
| --- | --- |
| `Getting logik out of Grasshoper\Designer\Designer` | The working tree. `origin` is https://github.com/Leandersteffan/pick-and-place branch `main`. |
| `Designer export life.gh` | The Grasshopper file in the repo. On 18 Nov 2026 the ghx was saved over it. It contains the cleaned Slice script. An older copy from `Backups/` can still put an old script back. |
| `Getting logik out of Grasshoper\Designer export ghx.ghx` | The Grasshopper file kept as text, one level above the git repo. Leave it out of git. Its embedded Slice script is the same text as `Scripts/Py3-261124_1b2fe.py`. |
| `First Task till week 2\Designer\Designer` | The `v1` snapshot, the version that printed. Leave it. |
| https://github.com/Leandersteffan/pick-and-place | The one repo. History is the three `v1` commits, the outside-pipeline save, the cleanup tagged `v2`, then the viewer. |
| Tag `v1` | Commit `0d1d4bc`, message "Lead the README with pick-and-place." Do not move this tag. |
| The commit after `v1` | `f911fe9`, "Move the tray and the slicing out of Grasshopper." |
| Tag `v2` | Commit `5d1acf5`. Older dated Grasshopper script copies are gone. The newest file of each component, the Rhino tray preview, and `Scripts/pipeline` stay. Do not move this tag. |
| The commit after `v2` | `32af4c1`, "Add a page that shows the combined gcode." The page, the schema, `output/`, and `report.py`. |
| The machine.json commit | `7ed44d1`, "Read the program paths from machine.json. Tested and working on Windows." |
| The window | `b58037e`, "Add a Rhino window that builds the part and slices it." |
| Current `main` | The pocket cut is included. No new tag. Open `plugin/print_in_place.py`. The window is in good shape for a housing, cloth traces, and a part such as the sequin. |
| `web/` | The page and the FastAPI service, on GitHub. `web/fixtures/demo-v1/` is a copy of one Slice. `web/app/src/builder/` is the builder. `web/fixtures/rhino-2026-11-19/` is the Rhino reference slice the tests compare against. `node_modules`, `dist`, and `web/server/.tmp/` are gitignored. |

`pick-and-place-old` and `pick-and-place-v2` were deleted. Do not recreate them. Do not push anywhere except https://github.com/Leandersteffan/pick-and-place.git.

`output/` is in the repository, including `combined_output.gcode` and `spec/spec.json`. Slice replaces that folder on the machine that runs it. Python caches, Rhino backup copies, `node_modules`, `dist`, `web/server/.tmp/`, and `machine.json` stay out of git. The template `machine.example.json` is the file that can be committed.

Check the active remote with `git remote -v` inside the working tree. It must be `https://github.com/Leandersteffan/pick-and-place.git`.

## How a slice works

Press Slice on `Designer export life.gh`. One press writes `output/combined_output.gcode`. There is no second program to run by hand. The housing has to be one closed solid on the layer `Default`. A box left on `Traces` makes Slice clear `output/` and stop before it writes the spec. That button exports the solid it is given. The pockets are cut earlier, by the solid difference on the canvas.

Press Slice in `plugin/print_in_place.py` for the same pipeline from the Rhino model. That button builds the spec itself, cuts the pockets out of the housing, and then starts the pipeline. The details are under The first plugin window.

1. Grasshopper still designs. The newest C# builds trace geometry, pause layers, pick locations, and a tray preview in the Rhino view. That preview is not the tray that is printed. Leave the preview.
2. The newest `Scripts/Py3-*_1b2fe.py` exports the housing and the spec, then starts the pipeline. It no longer contains the old shift helpers, the old temperature table, or a Prusa config path. ScriptParasite names files `{NickName}-{yyMMdd}_{first5 of the component guid}`. The newest date wins. A solve on 24 Nov 2026 wrote `Scripts/Py3-261124_1b2fe.py` (component `1b2fe464`), `C_-261124_3a356.cs`, `C_-261124_83c2c.cs`, and `Grid-261124_6b5ad.cs`. The Py3 file is the same text as the `261118` copy. The three C# files match the `261118` copies except the date in the namespace. The `261118` and `261117` copies are still in `Scripts/`. The same Py3 text is inside `Designer export life.gh` and the ghx. Slice inputs are `model`, `run`, `path`, `operations`, `printer`, and `braid`. `printer` has no wire. An empty printer name is written as `snapmaker u1`. The tray pin and the slicer pin are gone. Do not delete the newest file.
3. The export writes `output/spec/housing.3mf`, `housing.stl`, and `housing.step`, plus `spec.json`. For every `pcb` and `print` it also writes `part-{index}.stl` and sets `"mesh"` on that part. The project root is the folder that contains `Scripts` and `resources`. Find it from the Grasshopper document. Do not hardcode `c:\A\HPI\...`.
4. The button starts the Python named in `machine.json`, not Rhino's Python. It removes `PYTHONHOME`, `PYTHONPATH`, `PYTHONNOUSERSITE`, `PYTHONSTARTUP`, and `PYTHONSAFEPATH` from the child. The command is `python.exe -m pipeline <spec folder> --project <designer folder>`, cwd `Scripts`. Stdout and stderr go to `output/slice_log.txt`. If Rhino's environment leaks in, the tray step dies and no combined file appears.
5. `Scripts/pipeline` reads the spec, builds `output/spec/tray.stl`, slices the tray and the housing with Orca, shifts the toolpaths back onto the bed when the printer name is a Snapmaker U1, and writes one gcode file.

The browser builder's Slice button follows the same pipeline path. It posts the housing and the cutters to `/api/pocket`, then sends the cut housing to `/api/slice` with `write_output=true`. On success the server clears `output/` and writes `combined_output.gcode`, `slice_log.txt`, `spec/spec.json`, `spec/tray.stl`, the housing STL, and every part STL, the same files Rhino Slice writes. It also writes `output/check.txt`: the word OK when the gcode checker finds nothing wrong, or one problem per line. The viewer Regenerate button does not set `write_output` and writes nothing to `output/`.

`machine.json` sits in the Designer folder, next to `Scripts` and `resources`. It is the only source for a program that lives outside that folder. Keys are `platform` (`windows` or `mac`), `python`, `orca`, and `orca_machine`. `platform` has to match this computer (`win32` is `windows`, `darwin` is `mac`). Each of those three paths has to be a file that exists. A missing file, an empty path, or the wrong platform stops the slice. Nothing searches Program Files, `LOCALAPPDATA`, or `py -3`. There is no `prusa` key. Paths inside the Designer folder stay relative to the project root.

`Designer.gh` and `Designer [Jan-28 '26, 2036].gh` were removed in `32af4c1`. Solving an older save copies its scripts back over `Scripts/`. After changing the newest Py3 file, save that same script into the ghx and over `Designer export life.gh`, or the next open restores the old button. A commit of `Scripts/` does not update the file Rhino opens.

Orca slices the 3MF. That is the only slicer. `housing.step` can be a few kilobytes and empty, because STEP export skips meshes. The warning is harmless.

## The pipeline

`py -3 -m pipeline <spec folder> --project <designer folder>`. Modules:

| Module | Job |
| --- | --- |
| `run.py` | Load the spec, lay out the tray, slice, shift, assemble. |
| `traygen.py` | The tray solid and the pick points written back onto the spec. |
| `slicer.py` | Orca only. The executable and the machine profile come from `machine.json`. |
| `geometry.py` | Mesh bounds, the slicer's centering shift, the 10 mm housing gap. |
| `assemble.py` | Pause, cool, pick, place, tamp, prinjection. |
| `settings.py` | Temperatures, offsets, wipe spots. |
| `report.py` | Recomputes the bed offsets after a slice. `run()` does not call it. The web service may. Do not change the other pipeline modules to serve the web app. |
| `gcode_writer.py` | Low-level gcode lines, one folder above the package. |

U1 machine profile is the file named by `orca_machine` in `machine.json`. Process and filament are `resources/u1/process.json` and `filament.json`. Bed limits used for the nudge are X 0.5 to 270.5 and Y 1.0 to 271. Firmware for the U1 path is Klipper. Orca's executable is the `orca` path in that same file. `manifold3d` must be installed for the Python named there. The web service reads the same `orca` path when it slices.

Slicing is that Orca call for every printer name. The name chooses the retract and the bed correction. A wipe this program inserts on a U1 calls the printer's own nozzle clean. A Snapmaker U1 name runs the centering shift, the 10 mm housing gap, Klipper, and copies Orca's own start. Any other name, including `prusa xl` and `prusa mini`, skips that shift and wraps the Orca gcode with `resources/gcode_snippets/` (`XL_` or `MINI_` preamble and end). Those snippets are not a slicer.

Orca's `--slice 0` centers each mesh on the bed. Orca may also set the tray or the housing down turned by a right angle. Before the shift, the pipeline turns that toolpath back so the plastic matches the mesh, and the 10 mm gap is measured on those meshes. From above, a rectangular housing looks the same after half a turn, so the plastic is also compared with the mesh layer by layer (`_yaw_by_layers` in `geometry.py`). Another right angle is taken only when plastic lies where the mesh has none and that angle clearly fits better. That turn rotates arc offsets as well. After slicing, the shift is the extrusion center minus the mesh center. Only layer moves from the first `;LAYER_CHANGE` until the next `;TYPE:Custom` are shifted. Startup prime is not shifted. Arcs shift X and Y only, not I and J. A `G92` match must not swallow a `G2`. One shared bed nudge is applied to both files. The bed mesh line is rewritten from the housing bounds after that nudge.

## Tray

`traygen.py` follows the Grasshopper `Tray` class.

- The sheet under traces and plugs is 0.4 mm (`tracePlugDepth`). Trace slots are through-holes. A horizontal trace uses length × width. A vertical trace uses width × length. Width in the spec is the trace-width slider 2.5 plus the C# side offset 0.15, so 2.8.
- Layout order: traces grouped by width and height, horizontal then vertical, then plugs, then PCBs and prints. Origin is `(0,0,0)`. Column height limit is 110 mm. Minimum pick-to-plug clearance is 15 mm.
- `tray_spacing` is written as 3.0 to match the Grasshopper slider. The pipeline does not read that slider back. Changing the slider desynchronizes the spec until the exporter is taught to read it.
- A plug opening in the C# is a circle. The Python tray currently cuts the bounding square. There are no plugs in the current design.
- A PCB or print slot is the part bounding box plus `tray_offset` on each side. The usual offset is 2.0 mm. Pick XY is the center of the slot before that offset is applied to the cut. Pick Z is the part height plus 1.0 mm. The depth block is `size.z - 0.5`.
- The pocket is that block with the part's own mesh subtracted. The mesh is moved so its bounding-box bottom is on z=0 and its bounding-box center sits on the slot center. An optional `tray_rotation` turns it about that center. Do not paste an old tray mesh, and do not cut a silent rectangle. The component is not supposed to be a printed solid. Grasshopper subtracted the brep anyway. Closing small gaps in the exported STL is how the same subtraction runs outside.
- STL vertices are welded to 4 decimals. Open boundary loops are capped with a reversed triangle fan. The mesh has to be C-contiguous float32 vertices and uint32 faces for `manifold3d`. If it is still not manifold after a cap and a winding flip, the slice fails out loud.
- The pipeline writes `slot`, `pocket`, `pocket_depth`, and the final `pick` back onto the spec. A plug also gets `slot_shape` (`"circle"`). The Python tray still cuts the bounding square.

## Where parts land on the bed

Picks use only the shared bed nudge. Places, tamps, and prinjection use the bed nudge plus the housing move.

On a U1 slice, `housing_clearance` in `geometry.py` looks at the footprint of the whole build: the housing plus every trace, including its width, and every placed part. Unless that footprint and the tray are at least 10 mm apart in X, and the build's minimum Y is closer than the tray's maximum Y plus 10 mm, the housing gcode, the places, the tamps, and the prinjection move in +Y until the nearest point of the build is 10 mm clear. A trace or a part that sticks toward the tray sets that distance. Picks stay on the tray. A printer name that is not a Snapmaker U1 skips this extra Y and also skips the centering shift. The current spec is a U1, so both run. `report.py` returns zero offsets for a non-U1 name.

The slice checked on 18 Nov 2026, after the cleanup, had two `trace_cloth` parts, height 0.2, pause layer 12, and one pcb on pause layer 11. The housing moved 9.3 mm so the gap was 10 mm. The bed nudge was +0.5, +1.0 mm. The housing had 25 layers. The places landed on the housing. The 14 Nov slice had moved the housing 8.6 mm on a 16-layer file. The 3 Nov slice is kept outside the repo at `Getting logik out of Grasshoper\output-backup-2026-11-14`.

## The printer file

Order: Orca's own start (through, but not including, `PRINT_END`), the tray, one bare `PAUSE`, then the housing with pick-and-place inserted at each part's pause layer. `PauseLayer` empty means a late placement. Orca's start is copied as the slicer wrote it, including its own nozzle cleans, once, before the tray. The later "Nozzle Wipe Sequence" in our own code calls `ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD`, then `MOVE_TO_XY_IDLE_POSITION_EXTRUDER`, then `G90`, then one move that names X and Y. The clean leaves relative mode, and the idle move puts that mode back, so the first plain move has to be absolute and has to name X and Y. It does not travel to X 220 Y 15.

Klipper waits are `M104 S{temp} T{tool}` and then `TEMPERATURE_WAIT`. Cool uses `MAXIMUM=target+2`. Heat uses `MINIMUM=target-2`. The `M104` comes before the wait. Filament moves are blocked when the firmware is Klipper, the tracked temperature is known, and it is below 170. Prusa and Marlin still use `M109 R`. Do not call `_EXTRUDER_OFFSET_ACTION_WAIT_COOL_T0`. Startup `M109` lines belong to Orca's start, not to the pick waits.

Temperatures and offsets live in `settings.py`. Trace cloth cools to 180 and heats to 210, with place and pick Z offsets of -0.3. Trace braid cools to 160. A plug cools to 140. A pcb cools to 100, heats to 210, places 1 mm below the recorded Z, steps aside by 1 mm, then does prinjection (hover +5, inject -1.4, swipe -0.4). A generic print cools to 50 and heats to 230. Tamp depths: type 0 end 0.6, type 1 trace-trace 1.8, type 2 trace-plug 2.8, type 3 trace-pcb 2.3.

`U1_WIPE_LOCATION` `(220, 15, 3)` stays in `settings.py` so older files still match. A new U1 file does not travel there. Retract after the clean is 0.8. `writer.firmware` is `"klipper"` when the printer name is a Snapmaker U1, and that is set before the startup is copied. Orca is the slicer either way.

## spec.json

Version 1 of the file Rhino writes and the pipeline reads. The pipeline then adds tray fields. `web/schema/spec.v1.schema.json` describes that file, including the optional write-back fields. It is not a new spec.

Rhino writes: `version`, `printer`, `use_trace_braid`, `housing`, `tray` (`"generated"`), `tray_spacing`, `tray_origin`, and `parts[]`.

Every part has `type`, `place`, `pick`, and `pause_layer`. Types are `trace_braid`, `trace_cloth`, `plug`, `pcb`, and `print`. A trace also has `length`, `width`, `height`, `horizontal`, `line_from`, `line_to`, and `tamps` (`type` 0 to 3). A plug has `radius` and `height`. A pcb or print has `size`, `bbox_center`, `bbox_min`, `tray_offset`, `mesh`, and, for a pcb, `prinjection`. Type detection in the exporter: a Grasshopper `print` with a radius is a plug, one with geometry is a pcb, otherwise it is `trace_braid` or `trace_cloth` from the braid input.

The pipeline writes back: `slot` on laid-out parts, `pocket` plus `pocket_depth` on pcb and print parts, `slot_shape` on plugs, and it replaces `pick` with the point that meets the opening it actually cut.

`use_trace_braid` comes from the Grasshopper `braid` input and defaults to true when the input is missing. The latest slice had it false, so the traces were `trace_cloth`.

## The first plugin window

`plugin/print_in_place.py` is a Rhino 8 script, not an installed plugin. Run `ScriptEditor`, open that file, and press Run. Make housing adds a 20 by 12 by 3 mm box on `Default`. Draw housing uses Rhino's box command. Traces and vias go on `Traces`. A via point becomes a plug of radius 0.95 mm and height 2.8 mm, top at the point, and the tray places it. Only point snap stays on. Grid snap, center, end, midpoint, near, knot, quadrant, and intersection stay off. Ortho is on only while a trace or a housing box is being clicked. Height mm places the grid dots. It does not move the drawing plane. The bottom of an imported part sits at Z=0, centered on the housing. The status under the buttons names the layers that count: Default is the one closed housing, Part, Parts, or PLA is a component, and Subtract is the pocket solid. Any other layer name is left out. The file name does not decide this. Points on the component's Part layer are the contact points, drawn in red. Draw trace is the same as `Scripts/draw_trace.py`: it switches to the Traces layer, turns ortho on, and runs Rhino's line command. Show grid draws dots over the model at that height.

Generate tray writes the tray mesh on the Tray layer and draws the print bed on the Bed layer. The housing stays where it was drawn. The tray mesh moves so the nearest point of the build, the housing plus traces and placed parts, stays 10 mm clear. Pressing the button again deletes that preview and builds a new tray from the parts in the model. Remove tray deletes the tray mesh and leaves the housing where it is. Slice in that window writes `output/spec/spec.json` and runs the same pipeline command as the Grasshopper button. In the printer file the tray stays put and the housing moves by that same gap. The printer is `snapmaker u1`. Traces are `trace_cloth`. Trace width is 2.8 mm, trace height and layer height are 0.2 mm, and the pause layer is round(Z / 0.2) + 1. A trace end within 0.5 mm of a contact point is lifted so the trace top is one layer height above that contact. Before the housing is exported, Slice cuts the trace grooves and the closed solids on `Subtract` out of the housing. A trace groove is the extended trace line, extruded down by the trace height. Each cutter is scaled by 1.001 about its own bounding-box center. Slice stops if the housing volume does not drop. It does not send a print. Grasshopper stays closed. Do not publish a package for this step. The Grasshopper file still slices when it solves.

## The browser builder

`web/app/src/builder/` brings the plugin window into the page. Press Builder in the viewer toolbar. It designs and slices. It does not send a print. Both the builder and Make module place many bodies, where a body is a box with a corner radius. They show each body's exact position and size as editable fields, move a body by typed millimetres including Z, group bodies so they move together, and round a body by its corner radius. The main builder unions its bodies into the one housing, where one sharp body stays a plain box and disjoint bodies are one housing. A part marked as housing on the right joins that solid: Slice prints its mesh and cuts the traces and the other parts out of it, and does not pick it up. Make module settles its bodies together and unions two or more, or any rounded one, into the saved part. The tools are Draw box, Draw trace, Add via, Select, one Parts menu (the built-in parts, then the saved modules) with an Import button beside it for an STL, a printer choice (Snapmaker U1, Prusa XL, Prusa Mini, default Snapmaker U1) made before Slice, Grid mm, Height mm, Show grid, Undo, Redo, Delete, Clear, Generate tray, Remove tray, Slice, Make module, and Viewer. A housing is a drawn box, or a part marked as housing. Draw box is two corners and a height. There is no Make housing button. The page still has makeHousing for tests. A trace end is a white point. Click it and drag it along the trace to make the trace longer or shorter, or type the millimetres. The trace stays straight, keeps its printed height, and stays at least 1 mm long. Deleting an end deletes the whole trace. A contact that faces down shows through the part, and a trace can be drawn while looking from below. The drawing is kept in the browser (`keptDrawing.ts`): after a reload, or when the page was closed, the bodies, parts, traces, vias, the tray, the printer, the grid and the undo steps come back, and so does the part that was open in Make module. Each tab keeps its own drawing. Clear starts a new one. An STL that is too big for the browser to keep is named when it is imported. With Select on, a left drag on empty space is a selection window, in the builder and in Make module (`selectWindow.tsx`): left to right takes what is fully inside, right to left takes what it touches. It can start on the bed, beside it, in a side view, and from below. Delete, Backspace, Escape, Ctrl+A, Page Up, Page Down and Clear work in Make module as they do in the builder. A single contact can be selected and deleted there too, and deleting a body takes the contacts on it along. Tutorial in the toolbar of both pages opens cards that ring the control they are about and come back after a reload (`tour.ts`, `Tutorial.tsx`). In the builder they only explain (`builderTour.ts`). In Make module they draw a small LED with the user, and a card moves on when its step is done (`moduleTour.ts`). A via is a plug, the Grasshopper embeddable, not a part from the folder: radius 0.95 mm, height 2.8 mm. It stands on the surface you click, including anywhere along a trace, and Flip hangs it below that surface. Slice puts it on the tray and places it. A trace end that meets another trace runs out to the far edge of that trace, half a trace width, and stops there. Click any housing, trace, or part and drag it. While a part is dragged, the contact closest to the grab snaps to the nearest trace end or, when the grid is on, grid point, within 3 mm. Import asks Part or Housing after an STL is chosen. A part is saved in the library and placed: Slice cuts it out and picks it up. A housing is placed and marked as the housing: Slice prints that mesh and cuts traces and other parts out of it, and does not pick it up. Drawn boxes can still join the same housing. The file name is only the label. An imported part or housing has no contacts until Add contact is used, and the contact sits on the face that was clicked. A trace that ends on the contact is still printed 0.2 mm above it. Traces stay at the height you click, and they snap to the contacts of the parts placed in it. They do not jump to the top of that mesh. A click with Add via on a part stands the via on the contact of that part closest to the click, also inside a housing and at any Height mm. With Height mm at 0, a via beside the parts stands on the surface of the imported housing that was clicked. With a typed height, a via beside the parts stays at that height. The housing gets no hole for a via yet. An imported housing is drawn see-through, and a click goes through it to a trace, a via, or a part inside. A file that is not an STL mesh, or that is cut short, is refused. Slice reads from the shape of an imported or drawn part whether a trace or via goes in before or after it, at the places where the two touch (`partSurface.ts`, `turnOf` in `design.ts`). On a contact with the part only below it, such as a side contact beside a higher middle, the part goes in first and the trace waits for the layer of the part. Its groove stays open above it until then, with room for the nozzle, and no free end runs into the higher middle. On a contact that faces down, the trace goes in first, its top is at the contact, and nothing is pushed into that contact from above. Only a contact with the part above and below it is refused. A part that is wider below than above gets a pocket that is open up to its top, in the housing and in the tray (`/api/open`). Built-in parts have their contacts on top and are sliced as before. Add contact says which of these a contact is. A new part is centered on it. Slice cuts the traces and the parts out of the housing, and that cut housing is what the printer prints. The viewer shows the printer name from the file and does not change it. Make module draws a new part: a body from two corners and a height, then contact points clicked onto a body top, so a trace is printed 0.2 mm above that face. Make module also has Import STL. The mesh opens there, contacts are clicked on its faces, and Save stores the name, the mesh, and the contacts. With Select on, the opened mesh can be dragged, or moved by typed millimetres, and its contacts move with it. That place is not saved. A housing saved there is placed again as a housing. Undo and redo arrows sit at the front of both toolbars, and Make module has Select. Save stores it in the browser under a name, and it appears beside the built-in parts. Traces snap to its contacts. Slice cuts that body out of the housing. Export and Import part move it as one JSON file. The JSON gains a housing flag only when the saved module is a housing. That flag stays in the browser and is not a spec field. Each library part has a body mesh and a Subtract mesh in `src/builder/meshes/`, made by `web/app/scripts/library_meshes.py`. Select works like Rhino: click, a window from left to right takes what is fully inside, a window from right to left takes what it touches, and a drag moves the selection. Right drag orbits. Middle drag, or Shift and right drag, pans. Trace numbers match the plugin: width 2.8, height 0.2, pause layer round(Z / 0.2) + 1, a free end extended by width / 2 + 0.15 and a joined end by half the width, the 0.5 mm contact lift, and a type 3 tamp on each contact under the trace. The construction grid has 1 mm minor and 10 mm major lines and reaches into negative coordinates. The viewer's bed grid stays at 10 mm.

Generate tray posts the spec and the part meshes to `/api/tray` (`pnp_server/tray_api.py`). It runs `traygen.write_tray` and returns the tray and the `housing_clearance`. The preview moves the tray in -Y by that clearance, measured from the nearest point of the housing, the traces, and the placed parts. The housing stays where it was drawn. Remove tray deletes the preview. Slice cuts the trace grooves and each placed part's Subtract solid out of the housing through `/api/pocket` (`pnp_server/pocket_api.py`, `manifold3d`, every cutter scaled by 1.001, refused when the volume does not drop). A part marked as housing is uploaded as housing, not as a cutter. Then it slices as described under How a slice works. After a slice the viewer opens in Bed space, where the tray and the housing sit where they print. Design space draws the tray at the origin, on top of the housing. That is not the printed layout.

`pnp_server/gcode_check.py` checks a printer file against its spec. It requires one `PAUSE`, the tray before it, and the housing after it. It also requires every placement on its pause layer with the right pick and place Z, cool temperature, tamps, and holes, one tray shift and one housing shift, picks inside the tray, places inside the housing, and at least 10 mm between the tray and the housing, and the same clearance from the tray to the nearest point of the build. A trace that sits on a contact has to be placed after that part. `py -3 -m pnp_server.gcode_check <spec folder> [gcode]` prints OK or the problems. `compare()` says whether two files of one design pick and place the same things. `web/fixtures/rhino-2026-11-19/` is the Rhino slice of 19 Nov 2026, the reference. Do not regenerate it. `tests/test_gcode_check.py` checks that reference and mutated copies. `src/builder/rhinoFixture.test.ts` draws the same design in the builder, checks its spec against Rhino's within 0.02 mm, and writes `web/fixtures/rhino-2026-11-19/builder/`. `tests/test_builder_matches_rhino.py` cuts and slices that and compares it with the Rhino printer file. It skips when Orca is missing. Run the web tests before the server tests.

## Still inside Grasshopper, on purpose

The newest C# is the Grasshopper designer: traces, the grid, pause layers, and the preview tray. The plugin does not run it. Deleting the C# breaks the Grasshopper file. The newest Py3 is the Grasshopper exporter and the launcher. The plugin writes its own spec and does not use that script. `Scripts/pipeline` and `Scripts/gcode_writer.py` are the printer path either way. The older dated copies were removed. The commit before tag `v2`, and tag `v1`, still have the pre-cleanup copies. Do not delete a newest file.

## Leave alone unless asked

- `First Task till week 2` and `Backups/`.
- Moonraker, and sending a print. The glowing print already happened. Do not resend it.
- Do not rebuild the Rhino model or auto-layout the canvas.
- Do not "fix" the trace tamp that goes slightly below the bed. The printed file did the same kind of move. A far tamp can sit a few millimetres past the housing when the trace line is drawn longer than the box. That is the drawing, not a shift bug.
- Do not rename spec fields. The schema under `web/schema/` must keep matching the file Slice writes.
- Do not add a Moonraker client or any function that sends gcode to a printer. The web app is a viewer.

## Known sharp edges

- The live Grasshopper scripts are the `261124` names above. The `261118` and `261117` copies are still in `Scripts/`. Newest date wins. Do not delete the newest file.
- `tray_spacing` is hardcoded to 3.0 in the exporter.
- Plug holes in the Python tray are squares.
- A locked `combined_output.gcode` (open in Orca) can make Slice fail while it clears `output/`.
- On 18 Nov 2026 the ghx was saved over `Designer export life.gh`, and Slice wrote a printer file. After changing the newest Py3 file, both files have to carry the same script. Opening a file from `Backups/` can restore an older script. The housing must be a closed solid on layer `Default`.
- `machine.json` is local. Oliver opened the project on a Mac on 17 Nov 2026 and the slice ran. He had not installed the Human UI build for Mac, so the movable window did not appear. The printer pin is not fed by that window. An empty printer name becomes `snapmaker u1`. A file whose `platform` is `mac` is rejected on this Windows machine, which is the check that exists here. The same reader accepts a mac file when the computer is a Mac.
- The movable window is Human UI 0.8.10, which is the Windows build. The Paths component in the ghx has no inputs. It finds the Designer folder from the document and reads Orca from `machine.json`. Its outputs still build the component buttons and the bed files. The package-manager build does not open that window on a Mac. The test build `human-ui-0.9.43-rh8_27-any.yak` was not installed for the 17 Nov open. The path code does not search Program Files.

## Virtual environment

The web server and the tests run in a `.venv` at the project root. Create it once and install the pinned requirements.

On Windows:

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

Start the server from `web/server` on Windows: `.venv\Scripts\python.exe -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765`. On a Mac: `.venv/bin/python -m uvicorn pnp_server.app:app --host 127.0.0.1 --port 8765`.

`machine.json` is unchanged. Its python line can later point at `.venv\Scripts\python.exe` on Windows or `.venv/bin/python` on a Mac, and until then Rhino keeps the Python it has. UV was considered as the package manager and set aside for a later look.

## Where this stands, 30 Dec 2026

This is the list of what is done and what comes next. Update it when a task is finished or a new one is decided.

Done:

- The print of 17 Dec 2026 ran with `6d7de00`. Nothing newer has been printed.
- Import as Part or Housing with contacts on the clicked face, a drawing that survives a reload, trace ends that can be made longer or shorter, and the selection window: `a6212fa`.
- A housing that Orca turned is put back the right way round, also when it looks the same from above after half a turn: `b279191`.
- Make module: draws a body and contact points, saves the part in the browser under a name, and lists it beside the built-in parts. Deleting works there as in the builder.
- A tutorial on both pages. The one in Make module answers the walkthrough Oliver asked for, the one in the builder explains every tool.
- Virtual environment for the server and the tests. The slicing step still runs with the Python named in the local `machine.json`. UV was considered and not used.

Next:

1. The update mail to Prof. Baudisch, before the seminar on Tuesday, 5 Jan 2027. CC `hci-ps-ws-2026@lists.myhpi.de` is optional.

Later, when there is time:

- A test print of what was built after 17 Dec. It waits for the lab. What no print has shown yet is mainly an imported part, where the shape at the contact decides whether the trace goes in before or after it.
- A cut file for the traces: an SVG with the outline of every trace, so a cutting machine can cut the fabric. Oliver asked for it on 8 Dec. Not planned for now.
- Conductive filament on a second tool for the injection step, as an option (15 Dec).
- A test on another printer, such as the Prusa XL (15 Dec).
- The page online, so nobody has to download the code (8 Dec).

Spoken, and not taken on: a live view of the printer in its own mode, and driving the printer from the page by sending the file in lines or sections so a failed pick can be corrected (2 Dec). The page does not send a print. Do not build either unless asked.
