// The Make module tutorial. It draws a small LED on the real page, one step at a
// time. A step moves on by itself when it is done, Next and Back always work.
import { bodySize } from './design'
import { moduleStore, type ModuleState } from './moduleStore'
import { createTour, type TourCard } from './tour'

export type ModuleRing = 'body' | 'contact' | 'select' | 'clear' | 'name' | 'save' | 'stl' | 'back' | 'height' | 'size'

export interface ModuleStep extends TourCard<ModuleRing> {
  /** True when this change of the page finished the step. */
  happened?(now: ModuleState, before: ModuleState): boolean
  /** True when the step cannot be finished any more, so the one before it comes back. */
  lost?(now: ModuleState): boolean
}

const isOpen = (state: ModuleState) => state.bodies.length > 0 || state.contacts.length > 0 || state.imported !== null

const sized = (state: ModuleState) =>
  state.bodies.some((body) => {
    const size = bodySize(body)
    return Math.abs(size.x - 5) < 1e-6 && Math.abs(size.y - 3) < 1e-6
  })

const savedNow = (state: ModuleState) => state.saved.some((module) => module.id === state.name.trim())

const page = () => moduleStore.getState()

export const STEPS: readonly ModuleStep[] = [
  {
    title: 'What is a module?',
    text: 'A module is a part that goes into the housing, like an LED. Slice leaves a pocket for it, and the printer places it there. Here you draw a small LED, mark the two spots where its traces touch, and save it.',
    rings: [],
  },
  {
    title: 'Start with an empty page',
    text: 'You still have something open here. To keep it, press Save module first. Then press Clear. Saved modules stay.',
    rings: ['clear'],
    already: () => !isOpen(page()),
    happened: (now, before) => !isOpen(now) && isOpen(before),
  },
  {
    title: 'Draw the outline',
    text: 'Press Draw body. Click once on the bed for the first corner, then click again for the opposite corner. Any small box is fine, the exact size comes later.',
    rings: ['body'],
    happened: (now, before) => (now.draft?.b !== undefined && before.draft?.b === undefined) || now.bodies.length > before.bodies.length,
  },
  {
    title: 'Give it a height',
    text: 'On the right, change Body height mm to 1.5 and press Use.',
    rings: ['height'],
    already: () => page().bodies.length > 0 && !page().draft?.b,
    happened: (now, before) => now.bodies.length > before.bodies.length,
    lost: (now) => !now.draft?.b,
  },
  {
    title: 'Set the exact size',
    text: 'The body is selected, so its numbers are on the right. Set size X to 5 and size Y to 3. Press Enter after each number.',
    rings: ['size'],
    already: () => sized(page()),
    happened: (now, before) => sized(now) && !sized(before),
  },
  {
    title: 'Place two contacts',
    text: 'A contact is a spot where a trace touches the part. Press Place contacts. Click the top of the body near its left end, then near its right end. Each contact is a red ball, and the newest one is yellow because it is selected.',
    rings: ['contact'],
    happened: (now, before) => now.contacts.length >= 2 && before.contacts.length < 2,
  },
  {
    title: 'Name it and save',
    text: 'Type a new name, for example My LED, and press Save module. A name you used before replaces that module.',
    rings: ['name', 'save'],
    happened: (now, before) => now.saved !== before.saved && savedNow(now),
  },
  {
    title: 'You already have the part as a file?',
    text: 'Import STL opens a mesh from another CAD program. Choose Part if it goes into the housing, or Housing if it is what gets printed around the parts. Then click its contacts and save, as you just did. Only STL works, so export a STEP or 3MF file as STL first.',
    rings: ['stl'],
  },
  {
    title: 'Use your module',
    text: 'Press Back to builder and choose your module in the Parts menu. It lands in the middle of the housing, and a trace you draw snaps to its red contacts. If this one was only for practice, Delete under Saved modules removes it.',
    rings: ['back'],
  },
]

export const moduleTour = createTour(STEPS, 'pnp.tutorial.v1', 'module')

moduleStore.subscribe((now, before) => {
  const { step, next, back } = moduleTour.store.getState()
  if (step === null) return
  const open = STEPS[step]
  if (open.happened?.(now, before)) next()
  else if (open.lost?.(now)) back()
})

// A deleted part leaves its name in the field. Left there, Save would replace that module with the practice one.
moduleTour.store.subscribe((now, before) => {
  if (now.step === before.step || now.step === null || STEPS[now.step].rings[0] !== 'body') return
  if (!isOpen(page())) page().setName('')
})
