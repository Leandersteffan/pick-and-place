// The builder tutorial. It only explains: no card asks for anything, and nothing
// in the drawing changes. Next and Back turn the cards.
import { createTour, type TourCard } from './tour'

export type BuilderRing =
  | 'housing'
  | 'parts'
  | 'import'
  | 'module'
  | 'trace'
  | 'via'
  | 'select'
  | 'undo'
  | 'delete'
  | 'grid'
  | 'printer'
  | 'tray'
  | 'slice'
  | 'viewer'

export const CARDS: readonly TourCard<BuilderRing>[] = [
  {
    title: 'What is the builder?',
    text: 'Here you design an object with electronics inside. It has three things: the housing, which is printed, the parts that go into it, and the traces that connect them. While it prints the housing, the printer places the parts and traces inside by itself. This tutorial only explains, your drawing stays as it is.',
    rings: [],
  },
  {
    title: 'The housing',
    text: 'The housing is the plastic body around everything. Draw box makes a simple one: two corners, then the height. For any other shape, press Import, choose an STL file, and pick Housing.',
    rings: ['housing', 'import'],
  },
  {
    title: 'The parts',
    text: 'The Parts menu holds the electronics, for example the Sequin or the Xiao. A part you choose lands in the middle of the housing, at the bottom. Drag it to its place, and use Page Up to lift it layer by layer. Slice cuts a pocket for it. The red points on a part are its contacts, where a trace can touch it.',
    rings: ['parts'],
  },
  {
    title: 'Your own parts',
    text: 'A part that is not in the menu is made in Make module. You draw it there or open an STL file, mark its contacts, and save it. It is in the Parts menu from then on. Make module has its own tutorial.',
    rings: ['module'],
  },
  {
    title: 'The traces',
    text: 'A trace is the flat strip that carries the current from one contact to another. With Draw trace on, you click where it starts and where it ends. It snaps to red contacts and always runs straight along X or Y. With Select on, you can pull one end to make it longer or shorter.',
    rings: ['trace'],
  },
  {
    title: 'The vias',
    text: 'A via is a small metal plug that connects traces at two different heights. With Add via on, you click the trace or the contact it stands on. Slice does not cut a hole for it in the housing yet.',
    rings: ['via'],
  },
  {
    title: 'Select, move, delete',
    text: 'With Select on, a click picks one thing, and dragging over empty space draws a window that picks several. Drag to move them, or type the distance on the right. Delete or Backspace removes what is selected, and Clear removes everything. The two arrows undo and redo.',
    rings: ['select', 'delete', 'undo'],
  },
  {
    title: 'Looking around',
    text: 'Drag with the right mouse button to turn the view. Hold Shift as well to slide it, and use the wheel to zoom. Show grid puts dots on the drawing that clicks snap to. Height mm is the height of the grid, and of any trace or via you click into free space.',
    rings: ['grid'],
  },
  {
    title: 'The tray',
    text: 'The tray is a small holder that the printer prints first, beside the housing. Then it pauses, so you can lay the parts and traces into it. Later it picks them up from there. Generate tray only shows you the tray. Slice makes it anyway.',
    rings: ['tray'],
  },
  {
    title: 'Slice',
    text: 'Choose your printer first. Slice then cuts the pockets into the housing and writes the print file. Nothing is sent to the printer. If something does not fit, the message at the top right says what.',
    rings: ['printer', 'slice'],
  },
  {
    title: 'The viewer',
    text: 'After slicing, the viewer opens by itself. It plays the whole print, so you can check each pick and place before you print. The Viewer button opens it at any time.',
    rings: ['viewer'],
  },
]

export const builderTour = createTour(CARDS, 'pnp.builder-tutorial.v1', 'builder')
