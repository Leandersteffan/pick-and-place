// The design being built. Undo keeps the bodies, groups, parts, traces and vias.
// The viewer is a different store and is only replaced when the user opens it.
// Make housing and Draw housing add another body. They never replace the ones
// already there. Grouped bodies move together.
import { createStore } from 'zustand/vanilla'
import {
  placementCenter,
  bodyFromHousing,
  cornersError,
  designBounds,
  designContacts,
  gridDots,
  groupMates,
  housingFromCorners,
  LAYER_MM,
  moveBodies,
  nearestContact,
  partBox,
  SNAP_MM,
  setBodyCorner,
  setBodyRadius,
  setBodySize,
  skipBodyIds,
  STOCK_HOUSING,
  placedTrace,
  PRINTERS,
  traceRecord,
  viaBottom,
  type Body,
  type Design,
  type Placement,
  type TraceEnds,
  type Via,
} from './design'
import { highestId, isEmpty, isRaw, keepStore, keptShot, readKept, shotIds, type Shot } from './keptDrawing'
import { libraryPart } from './library'
import { contactHint, moduleStore } from './moduleStore'
import { contactSide } from './partSurface'

export type Tool = 'select' | 'housing' | 'trace' | 'via'
export type ItemKind = 'body' | 'part' | 'trace' | 'via' | 'trace-end'
export interface Picked {
  kind: ItemKind
  id: string
  /** 0 is the first clicked end, 1 the second. Only for a trace end. */
  end?: 0 | 1
}

/** The pin a drag should land on a trace end or a grid dot. Local to the part. */
export interface SnapGrab {
  partId: string
  lx: number
  ly: number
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

type Snapshot = Shot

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
  return a.kind === b.kind && a.id === b.id && (a.end ?? 0) === (b.end ?? 0)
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
  housing: 'Click two base corners, then the height. A housing is a box. Draw it again for another box.',
  trace: 'Click the first end. Trace ends, red contacts, vias, and grid dots snap. Select an end to move just that end.',
  via: 'Click a trace, anywhere along it, or the housing. The plug stands on that surface. Select it and press Flip to hang it below. Red points, trace ends, and grid dots snap.',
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
  /** Set while a part is dragged, so its nearest pin can snap. */
  snapGrab: SnapGrab | null
  /** The placed part whose top the next click adds a contact to. */
  contactFor: string | null

  setTool(tool: Tool): void
  setPrinter(printer: string): void
  setSnapGrab(grab: SnapGrab | null): void
  setContactFor(partId: string | null): void
  addContactAt(partId: string, x: number, y: number, z: number): void
  flipVia(id: string): void
  setGridSpacing(value: number): void
  setGridHeight(value: number): void
  makeHousing(): void
  clickHousing(x: number, y: number): void
  finishHousing(height: number): void
  placePart(id: string): void
  setHousing(id: string, housing: boolean): void
  dragPart(id: string, x: number, y: number): void
  dragSelection(dx: number, dy: number): void
  selectMany(picks: Picked[], additive: boolean): void
  setTray(tray: TrayPreview | null, message: string): void
  clickTrace(x: number, y: number, z: number): void
  /** `up` false hangs it below the point. `on` names what it stands on. */
  addVia(x: number, y: number, z: number, up?: boolean, on?: string): void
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
    if (pick.kind === 'trace' || pick.kind === 'trace-end') return state.traces.some((trace) => trace.id === pick.id)
    return state.vias.some((via) => via.id === pick.id)
  })
}

function selectedBodyIds(picks: Picked[]): string[] {
  return picks.filter((pick) => pick.kind === 'body').map((pick) => pick.id)
}

/** A pulled end stops this far from the other end, so the trace never gets too short to print. */
const SHORTEST_TRACE = 1

/** The one end of this trace that is selected, when the trace itself and its other end are not. */
function singleEnd(trace: TraceEnds, picks: Picked[]): 0 | 1 | null {
  if (picks.some((pick) => pick.kind === 'trace' && pick.id === trace.id)) return null
  const ends = picks.filter((pick) => pick.kind === 'trace-end' && pick.id === trace.id).map((pick) => (pick.end === 1 ? 1 : 0))
  return ends.length === 1 ? ends[0] : null
}

function alongX(trace: TraceEnds): boolean {
  return Math.abs(trace.x1 - trace.x0) >= Math.abs(trace.y1 - trace.y0)
}

/**
 * Pulls one end along the line of its trace, so the trace gets longer or
 * shorter and stays straight. It also keeps its printed height: a trace that
 * ends on a contact is printed above that contact, and pulling the end past the
 * contact must not drop it into the part.
 */
function pulledTrace(trace: TraceEnds, end: 0 | 1, dx: number, dy: number, design: Snapshot): TraceEnds {
  const flat = alongX(trace)
  const by = flat ? dx : dy
  if (by === 0) return trace
  const from = flat ? [trace.x0, trace.x1] : [trace.y0, trace.y1]
  const fixed = from[1 - end]
  const side = from[end] >= fixed ? 1 : -1
  const at = fixed + side * Math.max(SHORTEST_TRACE, (from[end] + by - fixed) * side)
  const built = traceRecord(trace, designContacts(design), design.traces)
  const z = built.ok ? built.part.place.z : Math.max(trace.z0, trace.z1)
  return { ...trace, z0: z, z1: z, [`${flat ? 'x' : 'y'}${end}`]: at }
}

/** Moves a whole trace, or only the ends that are selected. */
function movedTrace(trace: TraceEnds, picks: Picked[], dx: number, dy: number, dz: number, design: Snapshot): TraceEnds {
  const end = singleEnd(trace, picks)
  if (end !== null) {
    const pulled = pulledTrace(trace, end, dx, dy, design)
    return end === 1 ? { ...pulled, z1: pulled.z1 + dz } : { ...pulled, z0: pulled.z0 + dz }
  }
  if (picks.some((pick) => pick.kind === 'trace' && pick.id === trace.id)) {
    return { ...trace, x0: trace.x0 + dx, y0: trace.y0 + dy, z0: trace.z0 + dz, x1: trace.x1 + dx, y1: trace.y1 + dy, z1: trace.z1 + dz }
  }
  let next = trace
  for (const pick of picks) {
    if (pick.kind !== 'trace-end' || pick.id !== trace.id) continue
    if (pick.end === 1) next = { ...next, x1: next.x1 + dx, y1: next.y1 + dy, z1: next.z1 + dz }
    else next = { ...next, x0: next.x0 + dx, y0: next.y0 + dy, z0: next.z0 + dz }
  }
  return next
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
  printer: 'snapmaker u1',
  tool: 'select',
  draft: null,
  selection: [],
  message: 'Draw a box for the housing, place a part, then draw a trace between the red points or the white trace ends. Draw box again for a second body.',
  gridOn: false,
  gridSpacing: 2,
  gridHeight: 0,
  past: [],
  future: [],
  armed: null,
  tray: null,
  snapGrab: null,
  contactFor: null,

  setTool(tool) {
    set({ tool, draft: null, contactFor: null, message: HINT[tool] })
  },

  setPrinter(printer) {
    const name = printer.trim()
    if (!name) return
    set({ printer: name, message: `Printer set to ${name}. The next Slice writes that name into the file.` })
  },

  setSnapGrab(grab) {
    set({ snapGrab: grab })
  },

  setContactFor(partId) {
    set({
      contactFor: partId,
      message: partId ? 'Click the top of the part. The contact sits on that face, and a trace can snap to it.' : 'Contact placing cancelled.',
    })
  },

  addContactAt(partId, x, y, z) {
    const part = get().parts.find((item) => item.id === partId)
    const lib = part ? libraryPart(part.libraryId) : undefined
    if (!part || !lib) {
      set({ contactFor: null, message: 'Select a saved part or an imported STL first.' })
      return
    }
    const [x0, y0, z0, x1, y1, z1] = lib.box
    const lx = x - part.x
    const ly = y - part.y
    const lz = z - part.z
    if (
      lx < Math.min(x0, x1) - 0.5 ||
      lx > Math.max(x0, x1) + 0.5 ||
      ly < Math.min(y0, y1) - 0.5 ||
      ly > Math.max(y0, y1) + 0.5 ||
      lz < Math.min(z0, z1) - 0.5 ||
      lz > Math.max(z0, z1) + 0.5
    ) {
      set({ message: 'Click a face of the part.' })
      return
    }
    const sentence = moduleStore.getState().addContact(part.libraryId, lx, ly, lz)
    set({ contactFor: null, message: part.housing ? sentence : `${sentence} ${contactHint(contactSide(part.libraryId, { x: lx, y: ly, z: lz }), lz, Math.max(z0, z1))}`.trim() })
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
    const center = placementCenter(get())
    const housing = moduleStore.getState().saved.find((module) => module.id === id)?.housing === true
    const part: Placement = housing
      ? { id: nid(), libraryId: id, x: center.x, y: center.y, z: 0, housing: true }
      : { id: nid(), libraryId: id, x: center.x, y: center.y, z: 0 }
    const where = get().bodies.length > 0 || get().parts.some((item) => item.housing) ? 'centered on the housing' : 'at the origin, because there is no housing yet'
    const contacts =
      lib.contacts.length === 0
        ? 'It has no contacts yet. Select it and press Add contact.'
        : `${lib.contacts.length} contact points snap while a trace is drawn.`
    const role = housing
      ? `${id} is the housing. Slice prints this mesh and cuts traces and other parts out of it.`
      : `${id} added.`
    record(
      get,
      set,
      { ...shot(get()), parts: [...get().parts, part] },
      `${role} Its bottom is at Z=0, ${where}. ${contacts}`,
      { selection: [{ kind: 'part', id: part.id }], draft: null, tool: 'select' },
    )
  },

  setHousing(id, housing) {
    const part = get().parts.find((item) => item.id === id)
    if (!part || part.housing === housing) return
    record(
      get,
      set,
      { ...shot(get()), parts: get().parts.map((item) => (item.id === id ? { ...item, housing } : item)) },
      housing
        ? `${part.libraryId} is the housing now. Place parts and draw traces on it. Slice prints this mesh and cuts those out of it.`
        : `${part.libraryId} is a placed part again. Slice cuts it out of the housing and picks it up.`,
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
    let moveX = dx
    let moveY = dy
    const grab = get().snapGrab
    if (grab && has('part', grab.partId)) {
      const part = base.parts.find((item) => item.id === grab.partId)
      if (part) {
        const targets: { x: number; y: number; z: number }[] = []
        for (const trace of base.traces) {
          if (sel.some((pick) => (pick.kind === 'trace' || pick.kind === 'trace-end') && pick.id === trace.id)) continue
          targets.push({ x: trace.x0, y: trace.y0, z: trace.z0 }, { x: trace.x1, y: trace.y1, z: trace.z1 })
        }
        if (get().gridOn) {
          const dots = gridDots(designBounds(base), get().gridSpacing, get().gridHeight)
          if (Array.isArray(dots)) targets.push(...dots)
        }
        const originX = part.x + grab.lx
        const originY = part.y + grab.ly
        const near = nearestContact(originX + dx, originY + dy, targets, SNAP_MM)
        const alreadyThere = near !== null && Math.hypot(originX - near.x, originY - near.y) <= 0.5
        if (near && !alreadyThere) {
          moveX = near.x - originX
          moveY = near.y - originY
        }
      }
    }
    set({
      bodies: moveBodies(base.bodies, chosen, moveX, moveY, 0),
      parts: base.parts.map((part) => (has('part', part.id) ? { ...part, x: part.x + moveX, y: part.y + moveY } : part)),
      traces: base.traces.map((trace) => movedTrace(trace, sel, moveX, moveY, 0, base)),
      vias: base.vias.map((via) => (has('via', via.id) ? { ...via, x: via.x + moveX, y: via.y + moveY } : via)),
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
    const built = traceRecord(trace, designContacts(get()), get().traces)
    if (!built.ok) {
      set({ message: `${built.error} Click the other end again, or press Escape.` })
      return
    }
    const placed = placedTrace(trace, { ...get(), traces: [...get().traces, trace] })
    if (!placed.ok) {
      set({ draft: null, message: placed.error })
      return
    }
    const waits = placed.part.pause_layer > built.part.pause_layer ? ' It goes in after the part, through an opening above it.' : ''
    const note = placed.turn.note ? ` ${placed.turn.note}` : ''
    const lifted = built.part.place.z > Math.max(trace.z0, trace.z1) + 1e-6
    const low = built.part.place.z < LAYER_MM - EPS ? ' Its top is below the first layer. Select it and press Page Up.' : ''
    record(
      get,
      set,
      { ...shot(get()), traces: [...get().traces, trace] },
      `Trace added. Printed top Z ${mm(built.part.place.z)} mm, pause layer ${placed.part.pause_layer}.${lifted ? ' It ends on a contact, so it is printed one layer above it.' : ''}${waits}${note}${low} Click the next trace, or press Escape.`,
      { draft: null, selection: [{ kind: 'trace', id: trace.id }] },
    )
  },

  addVia(x, y, z, up = true, on = 'this point') {
    const via: Via = { id: nid(), x, y, z, up }
    const low = viaBottom(via) < -EPS ? ' Its bottom is below the bed.' : ''
    const how = up ? `It stands on ${on}, 0.95 mm radius and 2.8 mm tall. Select it and press Flip to hang it below.` : `It hangs below ${on}, because that contact faces down. It is 0.95 mm in radius and 2.8 mm tall.`
    record(get, set, { ...shot(get()), vias: [...get().vias, via] }, `Via added. ${how} Slice puts it on the tray.${low}`, {
      selection: [{ kind: 'via', id: via.id }],
    })
  },

  flipVia(id) {
    const via = get().vias.find((item) => item.id === id)
    if (!via) return
    const nextUp = via.up === false
    const flipped = { ...via, up: nextUp }
    if (viaBottom(flipped) < -EPS) {
      set({ message: 'That would push the via through the bed. Move it up first.' })
      return
    }
    record(
      get,
      set,
      { ...shot(get()), vias: get().vias.map((item) => (item.id === id ? flipped : item)) },
      nextUp ? 'The via stands on the point.' : 'The via hangs below the point.',
    )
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
    const sideways = picks.length === 1 && dz === 0 ? get().traces.find((trace) => singleEnd(trace, picks) !== null) : undefined
    if (sideways && (alongX(sideways) ? dx : dy) === 0) {
      set({ message: `This trace runs along ${alongX(sideways) ? 'X' : 'Y'}, so its end moves along ${alongX(sideways) ? 'X, with dx' : 'Y, with dy'}. To move the whole trace, click the trace itself.` })
      return
    }
    const has = (kind: ItemKind, id: string) => picks.some((pick) => pick.kind === kind && pick.id === id)
    const chosen = groupMates(selectedBodyIds(picks), get().groups)
    const next = shot(get())
    next.bodies = moveBodies(next.bodies, chosen, dx, dy, dz)
    next.parts = next.parts.map((part) => (has('part', part.id) ? { ...part, x: part.x + dx, y: part.y + dy, z: part.z + dz } : part))
    const before = shot(get())
    next.traces = next.traces.map((trace) => movedTrace(trace, picks, dx, dy, dz, before))
    next.vias = next.vias.map((via) => (has('via', via.id) ? { ...via, x: via.x + dx, y: via.y + dy, z: via.z + dz } : via))
    const below =
      dz < 0 &&
      (next.parts.some((part) => has('part', part.id) && partBox(part)[2] < -EPS) ||
      next.traces.some((trace) => (has('trace', trace.id) || picks.some((pick) => pick.kind === 'trace-end' && pick.id === trace.id)) && Math.min(trace.z0, trace.z1) < LAYER_MM - EPS) ||
        next.vias.some((via) => has('via', via.id) && viaBottom(via) < -EPS))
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
      if (pick.kind === 'trace-end') set({ selection: [pick], message: 'Trace end. Drag it along the trace to make the trace longer or shorter. The other end stays.' })
      else set({ selection: [pick] })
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
    next.traces = next.traces.filter((trace) => !has('trace', trace.id) && !picks.some((pick) => pick.kind === 'trace-end' && pick.id === trace.id))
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

const KEPT = 'pnp.drawing.v1'

/** What is written for the next load of the page. Without the undo steps it still holds the drawing. */
export function keptDrawing(state: BuilderState, steps: boolean): unknown {
  const { printer, gridOn, gridSpacing, gridHeight, tray } = state
  return {
    ...shot(state),
    printer,
    gridOn,
    gridSpacing,
    gridHeight,
    tray: tray && { positions: Array.from(tray.positions), clearance: tray.clearance },
    past: steps ? state.past : [],
    future: steps ? state.future : [],
  }
}

/** The state for a drawing written by keptDrawing, or null when there is none. */
export function drawingFromKept(raw: unknown): Partial<BuilderState> | null {
  if (!isRaw(raw)) return null
  const lost = new Set<string>()
  const design = keptShot(raw, lost)
  const steps = (value: unknown) => (Array.isArray(value) ? value.slice(-HISTORY).map((item) => keptShot(item)) : [])
  const past = steps(raw.past)
  const future = steps(raw.future)
  const highest = highestId([design, ...past, ...future].flatMap(shotIds))
  seq = Math.max(seq, highest)
  skipBodyIds(highest)
  const next: Partial<BuilderState> = { ...design, past, future }
  if (PRINTERS.some((item) => item.id === raw.printer)) next.printer = raw.printer as string
  if (typeof raw.gridSpacing === 'number' && raw.gridSpacing > 0) next.gridSpacing = raw.gridSpacing
  if (typeof raw.gridHeight === 'number') next.gridHeight = raw.gridHeight
  next.gridOn = raw.gridOn === true
  const tray = raw.tray
  if (isRaw(tray) && Array.isArray(tray.positions) && tray.positions.every(Number.isFinite) && typeof tray.clearance === 'number') {
    next.tray = { positions: Float32Array.from(tray.positions as number[]), clearance: tray.clearance }
  }
  const gone = lost.size === 0 ? '' : ` ${[...lost].join(', ')} is missing, because it is not in the Parts menu any more. Import it again.`
  if (!isEmpty(design) || gone) next.message = `Your last drawing is back. Clear starts a new one.${gone}`
  return next
}

// Read as soon as the page loads, after the saved modules are in the library.
const kept = drawingFromKept(readKept(KEPT))
if (kept) builderStore.setState(kept)
keepStore(builderStore, KEPT, ['bodies', 'groups', 'parts', 'traces', 'vias', 'printer', 'gridOn', 'gridSpacing', 'gridHeight', 'tray', 'past', 'future'], (state) => [
  keptDrawing(state, true),
  keptDrawing(state, false),
])
