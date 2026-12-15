// The module builder: draw body boxes, place the contact points on their tops,
// name it, and save. Draw body adds another body, it does not replace the ones
// already there. Saving settles every body together, refuses a contact that is
// off every top face, unions two or more bodies or any rounded body into one
// closed mesh, writes it to localStorage, and registers it so it shows up in the
// builder's parts. The built-in part names are reserved.
import { createStore } from 'zustand/vanilla'
import type { Vec3 } from '../model/spec'
import {
  bodyFromHousing,
  cornersError,
  groupMates,
  housingFromCorners,
  moveBodies,
  setBodyCorner,
  setBodyRadius,
  setBodySize,
  type Body,
  type Group,
} from './design'
import { LIBRARY, libraryPart } from './library'
import {
  activateModule,
  bytesToBase64,
  contactOnTopFace,
  deactivateModule,
  topContactAt,
  loadStoredModules,
  moduleFromStl,
  moduleKind,
  parseModuleJson,
  persistModules,
  settleModule,
  type Module,
} from './modules'
import { bodyStl, unionMeshes } from './slice'

export type ModuleTool = 'body' | 'contact' | 'select'
export type ModuleDraft = { a: { x: number; y: number }; b?: { x: number; y: number } } | null

export interface ModuleState {
  saved: Module[]
  bodies: Body[]
  groups: Group[]
  selection: string[]
  contacts: Vec3[]
  name: string
  tool: ModuleTool
  draft: ModuleDraft
  contactZ: number
  message: string
  past: ModuleShot[]
  future: ModuleShot[]

  setTool(tool: ModuleTool): void
  setName(name: string): void
  setContactZ(z: number): void
  clickBody(x: number, y: number): void
  finishBody(height: number): void
  /** Puts a contact on the top face under this XY. A miss is refused. */
  placeContact(x: number, y: number): void
  removeLastContact(): void
  undo(): void
  redo(): void
  clearContacts(): void
  selectBody(id: string | null, additive?: boolean): void
  group(): void
  ungroup(): void
  moveSelection(dx: number, dy: number, dz: number): void
  editBodyCorner(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodySize(id: string, axis: 'x' | 'y' | 'z', value: number): void
  editBodyRadius(id: string, value: number): void
  removeSelected(): void
  reset(): void
  save(): Promise<void>
  /** Stores a module from an imported JSON file. A built-in name is refused. The same name replaces the saved one. */
  importText(text: string): void
  /** The module id when the file was stored, or null when it was not an STL. */
  importStl(filename: string, bytes: Uint8Array): string | null
  addContact(id: string, x: number, y: number, z: number): string
  remove(id: string): void
}

function mm(n: number): string {
  return `${Math.round(n * 1000) / 1000}`
}

let groupSeq = 0
function gid(): string {
  groupSeq += 1
  return `mg${groupSeq}`
}

const HINT: Record<ModuleTool, string> = {
  body: 'Click the first base corner of a body. Each body you draw is one more box in the module.',
  contact: 'Click the top of a body. The contact sits on that face, and a trace that ends there is printed 0.2 mm above the body.',
  select: 'Click a body to select it. Shift-click adds more. The arrows undo and redo.',
}

interface ModuleShot {
  bodies: Body[]
  groups: Group[]
  contacts: Vec3[]
  selection: string[]
  draft: ModuleDraft
  tool: ModuleTool
  contactZ: number
}

function shot(state: ModuleShot): ModuleShot {
  return {
    bodies: state.bodies.map((body) => ({ ...body })),
    groups: state.groups.map((group) => ({ id: group.id, members: [...group.members] })),
    contacts: state.contacts.map((contact) => ({ ...contact })),
    selection: [...state.selection],
    draft: state.draft ? { a: { ...state.draft.a }, b: state.draft.b ? { ...state.draft.b } : undefined } : null,
    tool: state.tool,
    contactZ: state.contactZ,
  }
}

function record(get: () => ModuleState, set: (partial: Partial<ModuleState>) => void, next: Partial<ModuleShot>, message: string) {
  set({
    ...next,
    message,
    past: [...get().past, shot(get())].slice(-50),
    future: [],
  })
}

// Saved modules are live in the library as soon as this store is first imported,
// so placing them in the builder works even after a reload.
const stored = loadStoredModules()
for (const module of stored) activateModule(module)

function selectedIds(selection: string[]): string[] {
  return selection
}

export const moduleStore = createStore<ModuleState>()((set, get) => ({
  saved: stored,
  bodies: [],
  groups: [],
  selection: [],
  contacts: [],
  name: '',
  tool: 'body',
  draft: null,
  contactZ: 0,
  past: [],
  future: [],
  message: 'Draw the bodies, place the contact points on their tops, name it, then Save. The arrows undo.',

  setTool(tool) {
    set({ tool, draft: null, message: HINT[tool] })
  },

  setName(name) {
    set({ name })
  },

  setContactZ(z) {
    set({ contactZ: z })
  },

  clickBody(x, y) {
    const draft = get().draft
    if (!draft) {
      set({ draft: { a: { x, y } }, message: 'Click the opposite base corner.' })
      return
    }
    if (draft.b) return
    const bad = cornersError(draft.a.x, draft.a.y, x, y)
    if (bad) {
      set({ message: `${bad} Click the opposite corner again.` })
      return
    }
    set({ draft: { a: draft.a, b: { x, y } }, message: 'Type the body height on the right, then Use.' })
  },

  finishBody(height) {
    const draft = get().draft
    if (!draft?.b) return
    const housing = housingFromCorners(draft.a.x, draft.a.y, draft.b.x, draft.b.y, height)
    if (typeof housing === 'string') {
      set({ message: housing })
      return
    }
    const body = bodyFromHousing(housing)
    const size = `${mm(body.x1 - body.x0)} by ${mm(body.y1 - body.y0)} by ${mm(body.z1 - body.z0)} mm`
    const count = get().bodies.length + 1
    record(get, set, {
      bodies: [...get().bodies, body],
      selection: [body.id],
      draft: null,
      tool: 'contact',
      contactZ: body.z1,
    }, `Body ${size}. ${count} ${count === 1 ? 'body' : 'bodies'} now. Click the top to place a contact.`)
  },

  placeContact(x, y) {
    const point = topContactAt(get().bodies, x, y)
    if (!point) {
      set({ message: 'Click the top of a body. The contact sits on that face, and a trace is printed 0.2 mm above it.' })
      return
    }
    const contacts = [...get().contacts, point]
    record(get, set, { contacts, contactZ: point.z }, `Contact on the top at Z ${mm(point.z)}. A trace that ends here is printed 0.2 mm above the body.`)
  },

  removeLastContact() {
    const contacts = get().contacts
    if (contacts.length === 0) {
      set({ message: 'There are no contacts to remove.' })
      return
    }
    record(get, set, { contacts: contacts.slice(0, -1) }, `${contacts.length - 1} contacts left.`)
  },

  clearContacts() {
    record(get, set, { contacts: [] }, 'Contacts cleared. A module with no contacts is a print, not a pcb.')
  },

  undo() {
    const past = get().past
    if (past.length === 0) {
      set({ message: 'Nothing to undo.' })
      return
    }
    const previous = past[past.length - 1]
    set({ ...previous, past: past.slice(0, -1), future: [...get().future, shot(get())], message: 'Undid the last change.' })
  },

  redo() {
    const future = get().future
    if (future.length === 0) {
      set({ message: 'Nothing to redo.' })
      return
    }
    const next = future[future.length - 1]
    set({ ...next, future: future.slice(0, -1), past: [...get().past, shot(get())], message: 'Redid the change.' })
  },

  selectBody(id, additive = false) {
    if (!id) {
      set({ selection: [] })
      return
    }
    const current = get().selection
    if (!additive) {
      set({ selection: [id] })
      return
    }
    set({ selection: current.includes(id) ? current.filter((item) => item !== id) : [...current, id] })
  },

  group() {
    const ids = selectedIds(get().selection)
    if (ids.length < 2) {
      set({ message: 'Select two or more bodies to group.' })
      return
    }
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.includes(member)))
    record(get, set, { groups: [...groups, { id: gid(), members: ids }] }, `Grouped ${ids.length} bodies. They move together now.`)
  },

  ungroup() {
    const ids = new Set(get().selection)
    const groups = get().groups.filter((group) => !group.members.some((member) => ids.has(member)))
    if (groups.length === get().groups.length) {
      set({ message: 'None of the selected bodies are grouped.' })
      return
    }
    record(get, set, { groups }, 'Ungrouped the selection.')
  },

  moveSelection(dx, dy, dz) {
    if (![dx, dy, dz].every(Number.isFinite)) {
      set({ message: 'The move has to be numbers.' })
      return
    }
    const ids = selectedIds(get().selection)
    if (ids.length === 0) {
      set({ message: 'Select a body first.' })
      return
    }
    if (dx === 0 && dy === 0 && dz === 0) return
    const chosen = groupMates(ids, get().groups)
    record(get, set, { bodies: moveBodies(get().bodies, chosen, dx, dy, dz) }, `Moved ${chosen.size} ${chosen.size === 1 ? 'body' : 'bodies'}.`)
  },

  editBodyCorner(id, axis, value) {
    if (!Number.isFinite(value)) return
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodyCorner(body, axis, value) : body)) }, 'Moved the corner.')
  },

  editBodySize(id, axis, value) {
    if (!Number.isFinite(value) || value <= 0) {
      set({ message: 'A size has to be a positive number.' })
      return
    }
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodySize(body, axis, value) : body)) }, 'Changed the size.')
  },

  editBodyRadius(id, value) {
    record(get, set, { bodies: get().bodies.map((body) => (body.id === id ? setBodyRadius(body, value) : body)) }, 'Changed the corner radius.')
  },

  removeSelected() {
    const ids = new Set(get().selection)
    if (ids.size === 0) {
      set({ message: 'Select a body first.' })
      return
    }
    const bodies = get().bodies.filter((body) => !ids.has(body.id))
    const liveIds = new Set(bodies.map((body) => body.id))
    const groups = get().groups
      .map((group) => ({ ...group, members: group.members.filter((member) => liveIds.has(member)) }))
      .filter((group) => group.members.length >= 2)
    record(get, set, { bodies, groups, selection: [] }, `Deleted ${ids.size} ${ids.size === 1 ? 'body' : 'bodies'}.`)
  },

  reset() {
    record(get, set, { bodies: [], groups: [], selection: [], contacts: [], draft: null, tool: 'body' }, HINT.body)
  },

  async save() {
    const { bodies, contacts, name, saved } = get()
    const trimmed = name.trim()
    if (bodies.length === 0) {
      set({ message: 'Draw a body first.' })
      return
    }
    if (!trimmed) {
      set({ message: 'Type a name for the module.' })
      return
    }
    if (LIBRARY.some((part) => part.id === trimmed)) {
      set({ message: `${trimmed} is a built-in part name. Pick another name.` })
      return
    }
    const settled = settleModule(bodies, contacts)
    const offTop = settled.contacts.find((contact) => !contactOnTopFace(contact, settled.bodies))
    if (offTop) {
      set({ message: 'A contact is not on the top face of any body. Move it onto a body or remove it.' })
      return
    }
    const single = settled.bodies.length === 1 && settled.bodies[0].radius === 0
    let mesh: Uint8Array
    if (single) {
      mesh = bodyStl(settled.bodies[0])
    } else {
      set({ message: 'Unioning the bodies on the slice server...' })
      const union = await unionMeshes(settled.bodies.map((body, index) => ({ name: `body-${index}.stl`, bytes: bodyStl(body) })))
      if (typeof union === 'string') {
        set({ message: union })
        return
      }
      mesh = union
    }
    const b64 = bytesToBase64(mesh)
    const module: Module = {
      id: trimmed,
      box: settled.box,
      contacts: settled.contacts.map((contact) => [contact.x, contact.y, contact.z] as [number, number, number]),
      bodyStlB64: b64,
      subtractStlB64: b64,
    }
    const existing = saved.some((item) => item.id === trimmed)
    if (existing) deactivateModule(trimmed)
    activateModule(module)
    const next = existing ? saved.map((item) => (item.id === trimmed ? module : item)) : [...saved, module]
    persistModules(next)
    set({
      saved: next,
      message: `${existing ? 'Replaced' : 'Saved'} ${trimmed}: a ${moduleKind(module.contacts)} of ${settled.bodies.length} ${
        settled.bodies.length === 1 ? 'body' : 'bodies'
      } with ${module.contacts.length} contact${module.contacts.length === 1 ? '' : 's'}. It is in the builder's parts now.`,
    })
  },

  importStl(filename, bytes): string | null {
    try {
      const base = filename.replace(/\.stl$/i, '').trim() || 'Import'
      let name = base
      let n = 2
      while (LIBRARY.some((part) => part.id === name)) {
        name = `${base} ${n}`
        n += 1
      }
      const parsed = moduleFromStl(name, bytes)
      if (typeof parsed === 'string') {
        set({ message: parsed })
        return null
      }
      const { saved } = get()
      const existing = saved.some((module) => module.id === parsed.id)
      if (existing) deactivateModule(parsed.id)
      activateModule(parsed)
      const next = existing ? saved.map((item) => (item.id === parsed.id ? parsed : item)) : [...saved, parsed]
      persistModules(next)
      set({ saved: next, message: `Imported ${parsed.id}.` })
      return parsed.id
    } catch {
      set({ message: 'That STL could not be read.' })
      return null
    }
  },

  addContact(id, x, y, z) {
    const current = get().saved.find((module) => module.id === id)
    if (!current) return `${id} is a built-in part. Its contacts stay as they are.`
    const module = { ...current, contacts: [...current.contacts, [x, y, z] as [number, number, number]] }
    activateModule(module)
    const next = get().saved.map((item) => (item.id === id ? module : item))
    persistModules(next)
    set({ saved: next })
    return `Contact added on ${id}. A trace that ends there is printed 0.2 mm above it.`
  },

  importText(text) {
    const parsed = parseModuleJson(text)
    if (typeof parsed === 'string') {
      set({ message: parsed })
      return
    }
    if (LIBRARY.some((part) => part.id === parsed.id)) {
      set({ message: `${parsed.id} is a built-in part name. Pick another name.` })
      return
    }
    const { saved } = get()
    const existing = saved.some((module) => module.id === parsed.id)
    if (existing) deactivateModule(parsed.id)
    activateModule(parsed)
    const next = existing ? saved.map((item) => (item.id === parsed.id ? parsed : item)) : [...saved, parsed]
    persistModules(next)
    set({ saved: next, message: `${existing ? 'Replaced' : 'Imported'} ${parsed.id}. It is in the builder's parts now.` })
  },

  remove(id) {
    if (!get().saved.some((module) => module.id === id)) return
    deactivateModule(id)
    const next = get().saved.filter((module) => module.id !== id)
    persistModules(next)
    set({ saved: next, message: `Deleted ${id}. Builds that already placed it keep their copy until recompiled.` })
  },
}))

/** Kept so a name field can warn before Save. */
export function nameTaken(name: string): boolean {
  const trimmed = name.trim()
  return trimmed !== '' && libraryPart(trimmed) !== undefined
}
