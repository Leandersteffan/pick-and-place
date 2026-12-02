// The design being built. Undo keeps the housing, parts, traces and vias.
// The viewer is a different store and is only replaced when the user opens it.
// There is one housing. Making or drawing another replaces it.
import { createStore } from 'zustand/vanilla'
import {
  cornersError,
  designBounds,
  designContacts,
  gridDots,
  housingCenter,
  housingFromCorners,
  LAYER_MM,
  partBox,
  STOCK_HOUSING,
  traceRecord,
  type Design,
  type Housing,
  type Placement,
  type TraceEnds,
  type Via,
} from './design'
import { libraryPart, type LibraryId } from './library'

export type Tool = 'select' | 'housing' | 'trace' | 'via'
export type ItemKind = 'housing' | 'part' | 'trace' | 'via'
export interface Picked {
  kind: ItemKind
  id: string
}
export type Draft =
  | { tool: 'housing'; a: { x: number; y: number }; b?: { x: number; y: number } }
  | { tool: 'trace'; x: number; y: number; z: number }
  | null

export const HOUSING_ID = 'housing'

/** The generated tray, already moved so it clears the housing. Not part of undo, like the Rhino preview. */
export interface TrayPreview {
  positions: Float32Array
  clearance: number
}

interface Snapshot {
  housing: Housing | null
  parts: Placement[]
  traces: TraceEnds[]
  vias: Via[]
}

const HISTORY = 60
const EPS = 1e-9

function shot(state: Design): Snapshot {
  return {
    housing: state.housing ? { ...state.housing } : null,
    parts: state.parts.map((part) => ({ ...part })),
    traces: state.traces.map((trace) => ({ ...trace })),
    vias: state.vias.map((via) => ({ ...via })),
  }
}

function same(a: Snapshot, b: Snapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function samePick(a: Picked, b: Picked): boolean {
  return a.kind === b.kind && a.id === b.id
}

let seq = 1
function nid(): string {
  seq += 1
  return `b${seq}`
}

function mm(n: number): string {
  return `${Math.round(n * 1000) / 1000}`
}

const HINT: Record<Tool, string> = {
  select:
    'Click to select, Shift-click adds. Drag on empty space for a window: left to right takes what is fully inside, right to left takes what it touches. Drag a selected item to move the selection. Page Up and Page Down move it one layer.',
  housing: 'Click the first base corner.',
  trace: 'Click the first end. Red points, vias, and grid dots snap.',
  via: 'Click the via. Red points and grid dots snap. A via is a point, not a plug.',
}

export interface BuilderState extends Design {
  tool: Tool
  draft: Draft
  selection: Picked[]
  message: string
  gridOn: boolean
  gridSpacing: number
  gridHeight: number
  past: Snapshot[]
  future: Snapshot[]
  armed: Snapshot | null
  tray: TrayPreview | null

  setTool(tool: Tool): void
  setGridSpacing(value: number): void
  setGridHeight(value: number): void
  makeHousing(): void
  clickHousing(x: number, y: number): void
  finishHousing(height: number): void
  placePart(id: LibraryId): void
  dragPart(id: string, x: number, y: number): void
  dragSelection(dx: number, dy: number): void
  selectMany(picks: Picked[], additive: boolean): void
  setTray(tray: TrayPreview | null, message: string): void
  clickTrace(x: number, y: number, z: number): void
  addVia(x: number, y: number, z: number): void
  moveSelection(dx: number, dy: number, dz: number): void
  showGrid(): void
  hideGrid(): void
  select(pick: Picked | null, additive?: boolean): void
  selectAll(): void
  isSelected(pick: Picked): boolean
  removeSelected(): void
  cancelDraft(): void
  armHistory(): void
  commitArmed(): void
  undo(): void
  redo(): void
  clear(): void
}

type Set = (partial: Partial<BuilderState>) => void

function record(get: () => BuilderState, set: Set, next: Snapshot, message: string, extra: Partial<BuilderState> = {}) {
  const before = shot(get())
  set({
    ...next,
    message,
    past: [...get().past, before].slice(-HISTORY),
    future: [],
    armed: null,
    ...extra,
  })
}

/** Keeps only picks that still exist, for after undo and redo. */
function livePicks(state: Snapshot, picks: Picked[]): Picked[] {
  return picks.filter((pick) => {
    if (pick.kind === 'housing') return state.housing !== null
    if (pick.kind === 'part') return state.parts.some((part) => part.id === pick.id)
    if (pick.kind === 'trace') return state.traces.some((trace) => trace.id === pick.id)
    return state.vias.some((via) => via.id === pick.id)
  })
}

export const builderStore = createStore<BuilderState>()((set, get) => ({
  housing: null,
  parts: [],
  traces: [],
  vias: [],
  tool: 'select',
  draft: null,
  selection: [],
  message: 'Draw a housing, place a part, then draw a trace between the red points.',
  gridOn: false,
  gridSpacing: 2,
  gridHeight: 0,
  past: [],
  future: [],
  armed: null,
  tray: null,

  setTool(tool) {
    set({ tool, draft: null, message: HINT[tool] })
  },

  setGridSpacing(value) {
    set({ gridSpacing: value })
  },
  setGridHeight(value) {
    set({ gridHeight: value })
  },

  makeHousing() {
    const replaced = get().housing !== null
    record(
      get,
      set,
      { ...shot(get()), housing: { ...STOCK_HOUSING } },
      replaced ? 'The old housing is gone. A 20 by 12 by 3 mm housing is in its place.' : 'A 20 by 12 by 3 mm housing is on the bed.',
      { selection: [{ kind: 'housing', id: HOUSING_ID }], draft: null, tool: 'select' },
    )
  },

  clickHousing(x, y) {
    const draft = get().draft
    if (draft?.tool !== 'housing') {
      set({ draft: { tool: 'housing', a: { x, y } }, message: 'Click the opposite base corner.' })
      return
    }
    if (draft.b) return
    const bad = cornersError(draft.a.x, draft.a.y, x, y)
    if (bad) {
      set({ message: `${bad} Click the opposite corner again.` })
      return
    }
    set({
      draft: { tool: 'housing', a: draft.a, b: { x, y } },
      message: 'Move the mouse up to set the height, then click. You can also type the height on the right.',
    })
  },

  finishHousing(height) {
    const draft = get().draft
    if (draft?.tool !== 'housing' || !draft.b) return
    const housing = housingFromCorners(draft.a.x, draft.a.y, draft.b.x, draft.b.y, height)
    if (typeof housing === 'string') {
      set({ message: housing })
      return
    }
    const replaced = get().housing !== null
    const size = `${mm(housing.x1 - housing.x0)} by ${mm(housing.y1 - housing.y0)} by ${mm(housing.z1 - housing.z0)} mm`
    record(
      get,
      set,
      { ...shot(get()), housing },
      replaced ? `The old housing is gone. The new one is ${size}.` : `Housing ${size}.`,
      { selection: [{ kind: 'housing', id: HOUSING_ID }], draft: null, tool: 'select' },
    )
  },

  placePart(id) {
    const lib = libraryPart(id)
    if (!lib) return
    const center = housingCenter(get().housing)
    const part: Placement = { id: nid(), libraryId: id, x: center.x, y: center.y, z: 0 }
    const where = get().housing ? 'centered on the housing' : 'at the origin, because there is no housing yet'
    record(
      get,
      set,
      { ...shot(get()), parts: [...get().parts, part] },
      `${id} added. Its bottom is at Z=0, ${where}. ${lib.contacts.length} contact points snap while a trace is drawn.`,
      { selection: [{ kind: 'part', id: part.id }], draft: null, tool: 'select' },
    )
  },

  dragPart(id, x, y) {
    set({ parts: get().parts.map((part) => (part.id === id ? { ...part, x, y } : part)) })
  },

  dragSelection(dx, dy) {
    const base = get().armed
    if (!base) return
    const has = (kind: ItemKind, id: string) => get().selection.some((pick) => pick.kind === kind && pick.id === id)
    set({
      housing: base.housing && has('housing', HOUSING_ID)
        ? { ...base.housing, x0: base.housing.x0 + dx, x1: base.housing.x1 + dx, y0: base.housing.y0 + dy, y1: base.housing.y1 + dy }
        : base.housing,
      parts: base.parts.map((part) => (has('part', part.id) ? { ...part, x: part.x + dx, y: part.y + dy } : part)),
      traces: base.traces.map((trace) =>
        has('trace', trace.id) ? { ...trace, x0: trace.x0 + dx, y0: trace.y0 + dy, x1: trace.x1 + dx, y1: trace.y1 + dy } : trace,
      ),
      vias: base.vias.map((via) => (has('via', via.id) ? { ...via, x: via.x + dx, y: via.y + dy } : via)),
    })
  },

  selectMany(picks, additive) {
    const current = additive ? get().selection : []
    const merged = [...current, ...picks.filter((pick) => !current.some((item) => samePick(item, pick)))]
    set({ selection: merged, message: merged.length === 0 ? 'Nothing was inside the window.' : `${merged.length} selected.` })
  },

  setTray(tray, message) {
    set({ tray, message })
  },

  clickTrace(x, y, z) {
    const draft = get().draft
    if (draft?.tool !== 'trace') {
      set({ draft: { tool: 'trace', x, y, z }, message: `First end at Z ${mm(z)} mm. Click the other end. The line stays along X or Y.` })
      return
    }
    const trace: TraceEnds = { id: nid(), x0: draft.x, y0: draft.y, z0: draft.z, x1: x, y1: y, z1: z }
    const built = traceRecord(trace, designContacts(get()))
    if (!built.ok) {
      set({ message: `${built.error} Click the other end again, or press Escape.` })
      return
    }
    const lifted = built.part.place.z > Math.max(trace.z0, trace.z1) + 1e-6
    const low = built.part.place.z < LAYER_MM - EPS ? ' Its top is below the first layer. Select it and press Page Up.' : ''
    record(
      get,
      set,
      { ...shot(get()), traces: [...get().traces, trace] },
      `Trace added. Printed top Z ${mm(built.part.place.z)} mm, pause layer ${built.part.pause_layer}.${lifted ? ' It ends on a contact, so it is printed one layer above it.' : ''}${low} Click the next trace, or press Escape.`,
      { draft: null, selection: [{ kind: 'trace', id: trace.id }] },
    )
  },

  addVia(x, y, z) {
    const via: Via = { id: nid(), x, y, z }
    record(get, set, { ...shot(get()), vias: [...get().vias, via] }, 'Via added. It is a point, not a plug, and it is not part of the printer file.', {
      selection: [{ kind: 'via', id: via.id }],
    })
  },

  moveSelection(dx, dy, dz) {
    const picks = get().selection
    if (picks.length === 0) {
      set({ message: 'Select something first.' })
      return
    }
    if (![dx, dy, dz].every(Number.isFinite)) {
      set({ message: 'The move has to be numbers.' })
      return
    }
    if (dx === 0 && dy === 0 && dz === 0) return
    const has = (kind: ItemKind, id: string) => picks.some((pick) => pick.kind === kind && pick.id === id)
    const next = shot(get())
    next.parts = next.parts.map((part) => (has('part', part.id) ? { ...part, x: part.x + dx, y: part.y + dy, z: part.z + dz } : part))
    next.traces = next.traces.map((trace) =>
      has('trace', trace.id)
        ? { ...trace, x0: trace.x0 + dx, y0: trace.y0 + dy, z0: trace.z0 + dz, x1: trace.x1 + dx, y1: trace.y1 + dy, z1: trace.z1 + dz }
        : trace,
    )
    next.vias = next.vias.map((via) => (has('via', via.id) ? { ...via, x: via.x + dx, y: via.y + dy, z: via.z + dz } : via))
    const housingPicked = next.housing !== null && has('housing', HOUSING_ID)
    if (next.housing && housingPicked) {
      next.housing = { ...next.housing, x0: next.housing.x0 + dx, x1: next.housing.x1 + dx, y0: next.housing.y0 + dy, y1: next.housing.y1 + dy }
    }
    const below =
      dz < 0 &&
      (next.parts.some((part) => has('part', part.id) && partBox(part)[2] < -EPS) ||
      next.traces.some((trace) => has('trace', trace.id) && Math.min(trace.z0, trace.z1) < LAYER_MM - EPS) ||
        next.vias.some((via) => has('via', via.id) && via.z < -EPS))
    if (below) {
      set({ message: 'That would push something below the bed. A trace needs its top at least one layer up.' })
      return
    }
    const parts: string[] = []
    if (dx !== 0 || dy !== 0) parts.push(`${mm(dx)}, ${mm(dy)} mm in X and Y`)
    if (dz !== 0) parts.push(`${dz > 0 ? 'up' : 'down'} ${mm(Math.abs(dz))} mm`)
    const note = housingPicked && dz !== 0 ? ' The housing stays on the bed, so it only moved in X and Y.' : ''
    record(get, set, next, `Moved ${picks.length} ${picks.length === 1 ? 'item' : 'items'} ${parts.join(' and ')}.${note}`)
  },

  showGrid() {
    const dots = gridDots(designBounds(get()), get().gridSpacing, get().gridHeight)
    if (typeof dots === 'string') {
      set({ message: dots, gridOn: false })
      return
    }
    set({ gridOn: true, message: `Grid on: ${dots.length} dots, ${get().gridSpacing} mm apart, at height ${get().gridHeight} mm. The dots snap.` })
  },

  hideGrid() {
    set({ gridOn: false, message: 'Grid dots are hidden.' })
  },

  select(pick, additive = false) {
    if (!pick) {
      if (!additive) set({ selection: [] })
      return
    }
    const current = get().selection
    if (!additive) {
      set({ selection: [pick] })
      return
    }
    const exists = current.some((item) => samePick(item, pick))
    set({ selection: exists ? current.filter((item) => !samePick(item, pick)) : [...current, pick] })
  },

  selectAll() {
    const state = get()
    const all: Picked[] = [
      ...state.parts.map((part) => ({ kind: 'part' as const, id: part.id })),
      ...state.traces.map((trace) => ({ kind: 'trace' as const, id: trace.id })),
      ...state.vias.map((via) => ({ kind: 'via' as const, id: via.id })),
    ]
    set({ selection: all, message: `${all.length} parts, traces and vias selected. The housing is left out.` })
  },

  isSelected(pick) {
    return get().selection.some((item) => samePick(item, pick))
  },

  removeSelected() {
    const picks = get().selection
    if (picks.length === 0) {
      set({ message: 'Select something first.' })
      return
    }
    const has = (kind: ItemKind, id: string) => picks.some((pick) => pick.kind === kind && pick.id === id)
    const next = shot(get())
    if (has('housing', HOUSING_ID)) next.housing = null
    next.parts = next.parts.filter((part) => !has('part', part.id))
    next.traces = next.traces.filter((trace) => !has('trace', trace.id))
    next.vias = next.vias.filter((via) => !has('via', via.id))
    record(get, set, next, `Deleted ${picks.length} ${picks.length === 1 ? 'item' : 'items'}.`, { selection: [] })
  },

  cancelDraft() {
    set({ draft: null, tool: 'select', message: HINT.select })
  },

  armHistory() {
    if (get().armed) return
    set({ armed: shot(get()) })
  },

  commitArmed() {
    const armed = get().armed
    if (!armed) return
    const now = shot(get())
    if (same(armed, now)) {
      set({ armed: null })
      return
    }
    set({ past: [...get().past, armed].slice(-HISTORY), future: [], armed: null })
  },

  undo() {
    const past = get().past
    if (past.length === 0) return
    const prev = past[past.length - 1]
    set({
      ...prev,
      past: past.slice(0, -1),
      future: [shot(get()), ...get().future].slice(0, HISTORY),
      draft: null,
      armed: null,
      selection: livePicks(prev, get().selection),
      message: 'Undone.',
    })
  },

  redo() {
    const future = get().future
    if (future.length === 0) return
    const next = future[0]
    set({
      ...next,
      future: future.slice(1),
      past: [...get().past, shot(get())].slice(-HISTORY),
      draft: null,
      armed: null,
      selection: livePicks(next, get().selection),
      message: 'Redone.',
    })
  },

  clear() {
    record(get, set, { housing: null, parts: [], traces: [], vias: [] }, 'Cleared. Undo brings it back. The viewer is unchanged.', {
      draft: null,
      selection: [],
      gridOn: false,
      tool: 'select',
    })
  },
}))
