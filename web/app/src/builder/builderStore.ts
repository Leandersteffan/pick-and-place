// The design being built. Undo keeps the bodies, groups, parts, traces and vias.
// The viewer is a different store and is only replaced when the user opens it.
// Make housing and Draw housing add another body. They never replace the ones
// already there. Grouped bodies move together.
import { createStore } from 'zustand/vanilla'
import {
  bodiesCenter,
  bodyFromHousing,
  cornersError,
  designBounds,
  designContacts,
  gridDots,
  groupMates,
  housingFromCorners,
  LAYER_MM,
  moveBodies,
  partBox,
  setBodyCorner,
  setBodyRadius,
  setBodySize,
  STOCK_HOUSING,
  traceRecord,
  type Body,
  type Design,
  type Group,
  type Placement,
  type TraceEnds,
  type Via,
} from './design'
import { libraryPart } from './library'

export type Tool = 'select' | 'housing' | 'trace' | 'via'
export type ItemKind = 'body' | 'part' | 'trace' | 'via'
export interface Picked {
  kind: ItemKind
  id: string
}
export type Draft =
  | { tool: 'housing'; a: { x: number; y: number }; b?: { x: number; y: number } }
  | { tool: 'trace'; x: number; y: number; z: number }
  | null

/** The generated tray, already moved so it clears the housing. Not part of undo, like the Rhino preview. */
export interface TrayPreview {
  positions: Float32Array
  clearance: number
}

interface Snapshot {
  bodies: Body[]
  groups: Group[]
  parts: Placement[]
  traces: TraceEnds[]
  vias: Via[]
}

const HISTORY = 60
const EPS = 1e-9

function shot(state: Design): Snapshot {
  return {
    bodies: state.bodies.map((body) => ({ ...body })),
    groups: state.groups.map((group) => ({ ...group, members: [...group.members] })),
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
    'Click to select, Shift-click adds. Drag on empty space for a window: left to right takes what is fully inside, right to left takes what it touches. Drag a selected item to move the selection. Group bound bodies move together. Page Up and Page Down move it one layer.',
  housing: 'Click the first base corner. Each housing you draw is one more body.',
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
  placePart(id: string): void
  dragPart(id: string, x: number, y: number): void
  dragSelection(dx: number, dy: number): void
  selectMany(picks: Picked[], additive: boolean): void
  setTray(tray: TrayPreview | null, message: string): void
  clickTrace(x: number, y: number, z: number): void
  addVia(x: number, y: number, z: number): void
  moveSelection(dx: number, dy: number, dz: number): void
  editBodyCorner(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodySize(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodyRadius(id: string, value: number): void
  group(): void
  ungroup(): void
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
    if (pick.kind === 'body') return state.bodies.some((body) => body.id === pick.id)
    if (pick.kind === 'part') return state.parts.some((part) => part.id === pick.id)
    if (pick.kind === 'trace') return state.traces.some((trace) => trace.id === pick.id)
    return state.vias.some((via) => via.id === pick.id)
  })
}

function selectedBodyIds(picks: Picked[]): string[] {
  return picks.filter((pick) => pick.kind === 'body').map((pick) => pick.id)
}

function addBody(get: () => BuilderState, set: Set, body: Body, message: string) {
  record(get, set, { ...shot(get()), bodies: [...get().bodies, body] }, message, {
    selection: [{ kind: 'body', id: body.id }],
    draft: null,
    tool: 'select',
  })
}

export const builderStore = createStore<BuilderState>()((set, get) => ({
  bodies: [],
  groups: [],
  parts: [],
  traces: [],
  vias: [],
  tool: 'select',
  draft: null,
  selection: [],
  message: 'Draw a housing, place a part, then draw a trace between the red points. Draw housing again for a second body.',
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
    const first = get().bodies.length === 0
    addBody(
      get,
      set,
      bodyFromHousing(STOCK_HOUSING),
      first ? 'A 20 by 12 by 3 mm housing is on the bed.' : 'Another 20 by 12 by 3 mm body is on the bed.',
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
    const size = `${mm(housing.x1 - housing.x0)} by ${mm(housing.y1 - housing.y0)} by ${mm(housing.z1 - housing.z0)} mm`
    const first = get().bodies.length === 0
    addBody(get, set, bodyFromHousing(housing), first ? `Housing ${size}.` : `Another body ${size}.`)
  },

  placePart(id) {
    const lib = libraryPart(id)
    if (!lib) return
    const center = bodiesCenter(get().bodies)
    const part: Placement = { id: nid(), libraryId: id, x: center.x, y: center.y, z: 0 }
    const where = get().bodies.length > 0 ? 'centered on the housing' : 'at the origin, because there is no housing yet'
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
    const sel = get().selection
    const chosen = groupMates(selectedBodyIds(sel), base.groups)
    const has = (kind: ItemKind, id: string) => sel.some((pick) => pick.kind === kind && pick.id === id)
    set({
      bodies: moveBodies(base.bodies, chosen, dx, dy, 0),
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
    const chosen = groupMates(selectedBodyIds(picks), get().groups)
    const next = shot(get())
    next.bodies = moveBodies(next.bodies, chosen, dx, dy, dz)
    next.parts = next.parts.map((part) => (has('part', part.id) ? { ...part, x: part.x + dx, y: part.y + dy, z: part.z + dz } : part))
    next.traces = next.traces.map((trace) =>
      has('trace', trace.id)
        ? { ...trace, x0: trace.x0 + dx, y0: trace.y0 + dy, z0: trace.z0 + dz, x1: trace.x1 + dx, y1: trace.y1 + dy, z1: trace.z1 + dz }
        : trace,
    )
    next.vias = next.vias.map((via) => (has('via', via.id) ? { ...via, x: via.x + dx, y: via.y + dy, z: via.z + dz } : via))
    const below =
      dz < 0 &&
      (next.parts.some((part) => has('part', part.id) && partBox(part)[2] < -EPS) ||
      next.traces.some((trace) => has('trace', trace.id) && Math.min(trace.z0, trace.z1) < LAYER_MM - EPS) ||
        next.vias.some((via) => has('via', via.id) && via.z < -EPS))
    if (below) {
      set({ message: 'That would push something below the bed. A trace needs its top at least one layer up.' })
      return
    }
    const words: string[] = []
    if (dx !== 0 || dy !== 0) words.push(`${mm(dx)}, ${mm(dy)} mm in X and Y`)
    if (dz !== 0) words.push(`${dz > 0 ? 'up' : 'down'} ${mm(Math.abs(dz))} mm`)
    record(get, set, next, `Moved ${picks.length} ${picks.length === 1 ? 'item' : 'items'} ${words.join(' and ')}.`)
  },

  editBodyCorner(id, axis, value) {
    if (!Number.isFinite(value)) return
    const bodies = get().bodies.map((body) => (body.id === id ? setBodyCorner(body, axis, value) : body))
    record(get, set, { ...shot(get()), bodies }, `Body ${axis.toUpperCase()} corner set to ${mm(value)} mm.`)
  },

  editBodySize(id, axis, value) {
    if (!Number.isFinite(value) || value <= 0) {
      set({ message: 'A size has to be a positive number.' })
      return
    }
    const bodies = get().bodies.map((body) => (body.id === id ? setBodySize(body, axis, value) : body))
    record(get, set, { ...shot(get()), bodies }, `Body ${axis.toUpperCase()} size set to ${mm(value)} mm.`)
  },

  editBodyRadius(id, value) {
    const bodies = get().bodies.map((body) => (body.id === id ? setBodyRadius(body, value) : body))
    const body = bodies.find((item) => item.id === id)
    record(get, set, { ...shot(get()), bodies }, body ? `Corner radius set to ${mm(body.radius)} mm.` : 'Radius set.')
  },

  group() {
    const ids = selectedBodyIds(get().selection)
    if (ids.length < 2) {
      set({ message: 'Select two or more bodies to group.' })
      return
    }
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.includes(member)))
    record(get, set, { ...shot(get()), groups: [...groups, { id: nid(), members: ids }] }, `Grouped ${ids.length} bodies. They move together now.`)
  },

  ungroup() {
    const ids = new Set(selectedBodyIds(get().selection))
    if (ids.size === 0) {
      set({ message: 'Select a grouped body first.' })
      return
    }
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.has(member)))
    if (groups.length === get().groups.length) {
      set({ message: 'None of the selected bodies are grouped.' })
      return
    }
    record(get, set, { ...shot(get()), groups }, 'Ungrouped the selection. Those bodies move on their own again.')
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
    set({ selection: all, message: `${all.length} parts, traces and vias selected. The bodies are left out.` })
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
    next.bodies = next.bodies.filter((body) => !has('body', body.id))
    const liveIds = new Set(next.bodies.map((body) => body.id))
    next.groups = next.groups
      .map((group) => ({ ...group, members: group.members.filter((member) => liveIds.has(member)) }))
      .filter((group) => group.members.length >= 2)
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
    record(get, set, { bodies: [], groups: [], parts: [], traces: [], vias: [] }, 'Cleared. Undo brings it back. The viewer is unchanged.', {
      draft: null,
      selection: [],
      gridOn: false,
      tool: 'select',
    })
  },
}))
