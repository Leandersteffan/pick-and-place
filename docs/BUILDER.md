# Builder roadmap

The builder is in the app. It opens first. Viewer is the button that opens the player that was already there. Housing, the five parts, traces, vias, the grid, and the coordinate readout are in. Draw housing takes three clicks like Rhino's box: two base corners, then the height, or a typed height. Draw box adds one more body. There is no Make housing button. The page still has makeHousing for tests. It does not replace the bodies already there, so a design holds many bodies. A body is a box with a corner radius in millimetres, where radius 0 is a sharp box. Select one body and the coordinate panel shows its exact minimum corner and its exact size as editable fields, plus a corner radius limited to half the shorter base side. Editing a corner moves the body and keeps its size. Editing a size keeps the minimum corner and grows toward the maximum. Selecting several bodies lists each one and the combined bounds, and traces, vias and placed parts keep a precise X, Y, Z readout too. Shift-click selects several items. Page Up and Page Down, or the dx, dy and dz fields, move the selection, one 0.2 mm layer per press. Free clicks for traces and vias land at Height mm. Parts are drawn with their real body from the component file. `web/app/scripts/library_meshes.py` writes those meshes and their boxes into `web/app/src/builder/meshes/`. Run it again after a component file changes. It also writes each part's Subtract solid as `{name}-subtract.stl`.

Select works like Rhino. A click picks, and Shift-click adds or removes. A left drag on empty space is a window: left to right takes what is fully inside, right to left takes what it touches. Dragging a selected item moves the whole selection in X and Y, and the dx, dy and dz fields move it by typed millimetres, including Z, so a housing body moves up and down too. Group binds the selected bodies, after which a move or a drag of any member moves every member of that group by the same delta; Ungroup clears the binding on the selection. The readout of a single selected member still shows that member, not the whole group. Selected items turn yellow. Right drag orbits, Shift + right drag or middle drag pans, and the wheel zooms. In the drawing tools a left drag orbits too.

Generate tray, Remove tray, and Slice are in the builder. They need the slice server (`web/server`). Generate tray posts to `/api/tray`, which runs `pipeline.traygen.write_tray` and `pipeline.geometry.housing_clearance`. The tray preview moves in -Y, and the housing stays. Slice unions the housing bodies into the one `housing.stl` the spec already names: one sharp body stays a plain box so the current slice path does not change, and disjoint bodies are allowed as one housing. It posts the housing bodies and the cutters to `/api/pocket`, which joins the bodies into one solid: one groove per trace, the extended line extruded down by the trace height, plus each part's Subtract solid. Each cutter is scaled by 1.001 about its own centre, and the cut stops if the housing does not get smaller. Slice then sends the cut housing through the unchanged `/api/slice` and opens the viewer on the result. The slice also writes the same output files as Rhino Slice: `output/combined_output.gcode`, `output/slice_log.txt`, `output/spec/spec.json`, `output/spec/tray.stl`, the housing STL, and every part STL. It also writes `output/check.txt`: OK when the gcode checker finds nothing wrong, or one problem per line. The viewer Regenerate button does not write to `output/`. Unlike the Rhino window, the cut keeps every piece of the housing, so separate housing blocks survive it.



The app has three modes. The viewer is the app as it is today: load a finished project and play the housing, the tray, and the pick and place path. That mode stays. The builder is the Rhino plugin, in the browser. Opening the app starts in the builder. A Viewer button opens the current app on the project you just built, or on a project you load. Make module opens the third surface, where you draw a new library part.

## Make module

Make module builds a new library part, such as an LED, in the browser. Draw a body with two base corners and a typed height, the same three steps as the housing, and Draw body again for another box, so a part such as the sequin is a stack: a small body, then a larger body a millimetre or so above it. A body carries a corner radius, and selecting one shows its exact position and size as editable fields, the same as the main builder. Group bodies so they move together, and move them by typed millimetres including Z. Place the contact points with Place contacts: each click drops one at the Contact Z height, which starts on top of the newest body. Name it and Save. Saving settles every body together: the combined centre goes over the origin and the combined bottom goes to Z=0, and the contacts move with them. A contact that does not lie on the top face of some body is refused. One sharp body still saves without the server. Two or more bodies, or any rounded body, are unioned into one closed mesh on the slice server, and that same solid is the Subtract solid Slice cuts out of the housing. It writes the module to `localStorage` under `pnp.modules.v1`. Export downloads that same record as one JSON file, and Import part reads it back. On startup each saved module is registered into the library (`registerLibraryPart`) and its body and subtract meshes are put in the mesh cache (`preloadLibraryMesh`), so `libraryPart`, `compileProject`, and Slice resolve it exactly like a built-in. The body is both the drawn mesh and the Subtract solid Slice cuts out of the housing. A module is a pcb when it has contacts and a print when it has none, with the same spec fields the built-ins use. Saved modules appear as their own buttons in the builder toolbar next to the five built-ins; placing one, snapping traces to its contacts, and slicing all work the same way. The built-in names are reserved; saving over a module's own name replaces it, and Delete removes it from the library and `localStorage`.

The printer pipeline under `Scripts/pipeline` does not change. Spec fields do not change. The app does not send a print.

## What already exists and stays

The viewer is `web/app/src/App.tsx` and everything it mounts: the scene, the timeline, the gcode pane, and the side panel. Regenerate already runs the pipeline and marks the file stale until you rebuild it.

The side panel can already move a part, set `pause_layer`, undo, and type the two ends of a straight trace. Those commands live in `web/app/src/editor/commands.ts`. Adding a trace there uses the same width (2.8 mm), height (0.2 mm), and pause rule as the plugin (`round(Z / 0.2) + 1`). The builder should call those commands. It should not invent a second spec.

The plugin to copy is `plugin/print_in_place.py` and `plugin/spec_build.py`.

## What the builder is

A bed you can look at from above, with coordinates of the housing, the parts, the contact points, and the trace ends, each relative to the others. You build the same job the plugin builds.

- Make a housing. The stock one is 20 by 12 by 3 mm. You can also draw a box, and each one is one more body. They sit on the bed, and a move drags them in X, Y and Z. Round a body by its corner radius, up to half the shorter base side.
- Place Sequin, Xiao, WS2812b, Flora, and CR2032, plus any saved module, from the Parts menu. Import reads an STL, adds it to that menu, and places it on the bed. It starts as a placed part: Slice cuts it out and picks it up. Click it and press Make this the housing to print that mesh as the housing. Traces and other parts placed on it are then cut out of it. Press the button again and it is a placed part once more. The file name does not decide this. The bottom is at Z=0, centered on the housing. Red contacts and white trace ends snap. Choose Snapmaker U1, Prusa XL, or Prusa Mini before Slice. The default is the Snapmaker U1.
- Draw a trace by clicking. It is straight along X or along Y. While you draw it, only point snap is on, and ortho holds the line square. A trace that ends within 0.5 mm of a contact is lifted so its top is one layer above that contact.
- Add a via. It is a plug, not a part from the folder: radius 0.95 mm, height 2.8 mm, top on the click, drawn as that tapered cylinder. Slice puts it on the tray and places it. Set Height mm to the housing top before you click, so the plug sits in the housing.
- Show a grid at a chosen height. The grid does not move the drawing plane.
- Generate tray. This is the real tray mesh, same size as the pipeline builds. It is drawn apart so the nearest point of the build, the housing plus traces and placed parts, stays 10 mm clear. The housing stays. Pressing it again replaces the tray with one built from the parts that are there now. Remove tray deletes that mesh and leaves everything else.
- Slice. Cut the trace grooves and the Subtract solids out of the housing first. Each cutter is scaled by 1.001. If the housing does not get smaller, Slice stops. Then the existing Regenerate path runs the pipeline and replaces `output/` with the same files Rhino Slice produces, plus `output/check.txt`. It does not send a print.
- Watch. The Viewer button opens the current viewer on that file.

## Order of work

Each step leaves the viewer working. A step is done when you can do it in the builder and the viewer still plays a loaded project.

1. Two modes. The app opens on the builder. Viewer is a button and shows today's app, unchanged. The builder can be empty.
2. The bed, a housing box, and a readout of its size and position.
3. Place the sequin. Show its two contact points. The readout lists them against the housing.
4. Draw a trace by clicking, with snap and ortho. The spec record matches `spec_build.py`. Delete and undo use the commands that already exist.
5. The other four parts, the via, and the grid.
6. Generate tray and Remove tray, in the builder view. The housing does not move.
7. Slice from the builder, then Viewer opens on the result.

## Not in this pass

A new spec for user parts, braid instead of cloth, plugs, another printer, and drawing the nozzle path in the builder. The viewer already shows the path. A module with no contacts is a print, one with contacts is a pcb, and its pocket is its unioned body.
