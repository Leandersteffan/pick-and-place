# Builder roadmap

The builder is in the app. It opens first. Viewer is the button that opens the player that was already there. Housing, the five parts, traces, vias, the grid, and the coordinate readout are in. Draw housing takes three clicks like Rhino's box: two base corners, then the height, or a typed height. There is one housing, and a new one replaces the old. Shift-click selects several items. Page Up and Page Down, or the dx, dy and dz fields, move the selection, one 0.2 mm layer per press. Free clicks for traces and vias land at Height mm. Parts are drawn with their real body from the component file. `web/app/scripts/library_meshes.py` writes those meshes and their boxes into `web/app/src/builder/meshes/`. Run it again after a component file changes. It also writes each part's Subtract solid as `{name}-subtract.stl`.

Select works like Rhino. A click picks, and Shift-click adds or removes. A left drag on empty space is a window: left to right takes what is fully inside, right to left takes what it touches. Dragging a selected item moves the whole selection in X and Y. Selected items turn yellow. Right drag orbits, Shift + right drag or middle drag pans, and the wheel zooms. In the drawing tools a left drag orbits too.

Generate tray, Remove tray, and Slice are in the builder. They need the slice server (`web/server`). Generate tray posts to `/api/tray`, which runs `pipeline.traygen.write_tray` and `pipeline.geometry.housing_clearance`. The tray preview moves in -Y, and the housing stays. Slice posts the housing and the cutters to `/api/pocket`: one groove per trace, the extended line extruded down by the trace height, plus each part's Subtract solid. Each cutter is scaled by 1.001 about its own centre, and the cut stops if the housing does not get smaller. Slice then sends the cut housing through the unchanged `/api/slice` and opens the viewer on the result. The slice also writes the same output files as Rhino Slice: `output/combined_output.gcode`, `output/slice_log.txt`, `output/spec/spec.json`, `output/spec/tray.stl`, the housing STL, and every part STL. It also writes `output/check.txt`: OK when the gcode checker finds nothing wrong, or one problem per line. The viewer Regenerate button does not write to `output/`. Unlike the Rhino window, the cut keeps every piece of the housing, so separate housing blocks survive it.



The app has two modes. The viewer is the app as it is today: load a finished project and play the housing, the tray, and the pick and place path. That mode stays. The builder is the Rhino plugin, in the browser. Opening the app starts in the builder. A Viewer button opens the current app on the project you just built, or on a project you load.

The printer pipeline under `Scripts/pipeline` does not change. Spec fields do not change. The app does not send a print.

## What already exists and stays

The viewer is `web/app/src/App.tsx` and everything it mounts: the scene, the timeline, the gcode pane, and the side panel. Regenerate already runs the pipeline and marks the file stale until you rebuild it.

The side panel can already move a part, set `pause_layer`, undo, and type the two ends of a straight trace. Those commands live in `web/app/src/editor/commands.ts`. Adding a trace there uses the same width (2.8 mm), height (0.2 mm), and pause rule as the plugin (`round(Z / 0.2) + 1`). The builder should call those commands. It should not invent a second spec.

The plugin to copy is `plugin/print_in_place.py` and `plugin/spec_build.py`.

## What the builder is

A bed you can look at from above, with coordinates of the housing, the parts, the contact points, and the trace ends, each relative to the others. You build the same job the plugin builds.

- Make a housing. The stock one is 20 by 12 by 3 mm. You can also draw a box. It sits on the bed. Later moves do not drag it.
- Place Sequin, Xiao, WS2812b, Flora, and CR2032 at the size stored in `resources/Components/`. The bottom is at Z=0, centered on the housing. The red points are the only snap points.
- Draw a trace by clicking. It is straight along X or along Y. While you draw it, only point snap is on, and ortho holds the line square. A trace that ends within 0.5 mm of a contact is lifted so its top is one layer above that contact.
- Add a via as a point. It is not a plug.
- Show a grid at a chosen height. The grid does not move the drawing plane.
- Generate tray. This is the real tray mesh, same size as the pipeline builds. It is drawn apart from the housing so the gap is 10 mm. The housing stays. Pressing it again replaces the tray with one built from the parts that are there now. Remove tray deletes that mesh and leaves everything else.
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

Designing a new library part, a new spec for those parts, braid instead of cloth, plugs, another printer, and drawing the nozzle path in the builder. The viewer already shows the path.
