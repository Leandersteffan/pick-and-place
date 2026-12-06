// Parts from resources/Components, settled the way the Rhino window settles an
// import: the whole file's bottom goes to Z=0 and its centre goes to the origin.
// A placement then moves that origin onto the housing centre.
//
// meshes/*.stl and meshes/boxes.json are written by scripts/library_meshes.py:
// the body on the Part, Parts or PLA layer, and its tight box.
//
// The Rhino window only paints points on the Part layer. Xiao's pins and the
// WS2812b pads live on other layers in those files. They are the points a trace
// has to meet, so the builder snaps to them.
import boxes from './meshes/boxes.json'

export type LibraryId = 'Sequin' | 'Xiao' | 'WS2812b' | 'Flora' | 'CR2032'

export type Box6 = [number, number, number, number, number, number]

export interface LibraryPart {
  /** A built-in LibraryId, or a saved module's name. */
  id: string
  file: string
  kind: 'pcb' | 'print'
  /** Body box after settle. [x0, y0, z0, x1, y1, z1]. */
  box: Box6
  /** Contact points in the same frame. */
  contacts: [number, number, number][]
}

const BOXES = boxes as Record<LibraryId, Box6>

export const LIBRARY: readonly LibraryPart[] = [
  {
    id: 'Sequin',
    file: 'Sequin.3dm',
    kind: 'pcb',
    box: BOXES.Sequin,
    contacts: [
      [-3.4924, 0.0502, 1.9976],
      [3.4923, 0.0459, 1.9976],
    ],
  },
  {
    id: 'Xiao',
    file: 'Xiao.3dm',
    kind: 'pcb',
    box: BOXES.Xiao,
    contacts: [
      [-7.7642, 7.62, 4.96],
      [-5.2242, 7.62, 4.95],
      [-2.6842, 7.62, 4.95],
      [-0.1442, 7.62, 4.95],
      [2.3958, 7.62, 4.95],
      [4.9358, 7.62, 4.95],
      [7.4758, 7.62, 4.95],
      [7.4758, -7.62, 4.96],
      [4.9358, -7.62, 4.95],
      [2.3958, -7.62, 4.95],
      [-0.1442, -7.62, 4.95],
      [-2.6842, -7.62, 4.95],
      [-5.2242, -7.62, 4.95],
      [-7.7642, -7.62, 4.95],
    ],
  },
  {
    id: 'WS2812b',
    file: 'WS2812b.3dm',
    kind: 'pcb',
    box: BOXES.WS2812b,
    contacts: [
      [1.6, -2.05, 1.85],
      [-1.6, 2.05, 1.85],
      [1.6, 2.05, 1.85],
      [-1.6, -2.05, 1.85],
    ],
  },
  {
    id: 'Flora',
    file: 'FloraPixel.3dm',
    kind: 'pcb',
    box: BOXES.Flora,
    contacts: [
      [0, 5.207, 3.2839],
      [-5.207, 0, 3.2839],
      [0, -5.207, 3.2839],
      [5.207, 0, 3.2839],
    ],
  },
  {
    id: 'CR2032',
    file: 'CR2032.3dm',
    kind: 'print',
    box: BOXES.CR2032,
    contacts: [
      [-7, 12.4566, 3.2],
      [7, 12.4566, 3.2],
    ],
  },
]

// Saved modules register here at startup, so libraryPart resolves them by name
// the same way it resolves a built-in. The body and subtract meshes are kept in
// libraryMeshes' cache, not here.
const registered = new Map<string, LibraryPart>()

export function registerLibraryPart(part: LibraryPart): void {
  registered.set(part.id, part)
}

export function unregisterLibraryPart(id: string): void {
  registered.delete(id)
}

export function registeredParts(): LibraryPart[] {
  return [...registered.values()]
}

export function libraryPart(id: string): LibraryPart | undefined {
  return LIBRARY.find((part) => part.id === id) ?? registered.get(id)
}
