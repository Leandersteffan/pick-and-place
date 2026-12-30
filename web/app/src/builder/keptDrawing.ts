// The open drawing, kept in the browser, so a reload brings it back. Every tab
// keeps its own drawing (sessionStorage). The last one from any tab is kept too
// (localStorage), for a page that was closed and is opened again. Nothing here
// goes to a server, and Clear or Undo work on a drawing that came back.
import type { StoreApi } from 'zustand/vanilla'
import { createDebounceScheduler } from '../autosave/scheduler'
import type { Body, Design, Group, Placement, TraceEnds, Via } from './design'
import { libraryPart } from './library'

export type Area = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type Shot = Omit<Design, 'printer'>

/** This tab first, then the browser. Empty outside a browser, and when storage is blocked. */
export function browserAreas(): Area[] {
  if (typeof window === 'undefined') return []
  const areas: Area[] = []
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      areas.push(window[name])
    } catch {
      // Blocked storage: the page works, it only forgets the drawing on a reload.
    }
  }
  return areas
}

export function readKept(key: string, areas: readonly Area[] = browserAreas()): unknown {
  for (const area of areas) {
    try {
      const text = area.getItem(key)
      if (text) return JSON.parse(text) as unknown
    } catch {
      // Unreadable: try the next one.
    }
  }
  return null
}

/** Writes the first version that fits. An area where none fits is emptied, so an older drawing never comes back as the last one. */
export function writeKept(key: string, versions: readonly unknown[], areas: readonly Area[] = browserAreas()): void {
  const texts = versions.map((version) => JSON.stringify(version))
  for (const area of areas) {
    const fits = texts.some((text) => {
      try {
        area.setItem(key, text)
        return true
      } catch {
        return false
      }
    })
    if (fits) continue
    try {
      area.removeItem(key)
    } catch {
      // Nothing more to do.
    }
  }
}

/** Writes the store shortly after a change of one of these fields, and at the latest when the page goes away. */
export function keepStore<S>(store: StoreApi<S>, key: string, fields: readonly (keyof S)[], versions: (state: S) => unknown[], areas: readonly Area[] = browserAreas()): void {
  if (areas.length === 0) return
  const save = createDebounceScheduler(() => writeKept(key, versions(store.getState()), areas), 200, 1000)
  store.subscribe((state, previous) => {
    if (fields.some((field) => state[field] !== previous[field])) save.trigger()
  })
  if (typeof window !== 'undefined') window.addEventListener('pagehide', () => save.flush())
}

type Raw = Record<string, unknown>

export function isRaw(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The items of a list that have an id and a number in every one of these fields. */
function items<T>(value: unknown, numbers: readonly string[]): T[] {
  if (!Array.isArray(value)) return []
  return value.filter((item) => isRaw(item) && typeof item.id === 'string' && numbers.every((key) => Number.isFinite(item[key]))) as T[]
}

const BOX = ['x0', 'y0', 'z0', 'x1', 'y1', 'z1'] as const

export function keptBodies(value: unknown): Body[] {
  return items<Body>(value, [...BOX, 'radius'])
}

export function keptGroups(value: unknown, bodies: readonly Body[]): Group[] {
  const live = new Set(bodies.map((body) => body.id))
  return items<Group>(value, []).filter((group) => Array.isArray(group.members) && group.members.length >= 2 && group.members.every((id) => live.has(id)))
}

/** A saved drawing, checked item by item. `lost` collects the parts that are not in the Parts menu any more. */
export function keptShot(value: unknown, lost?: Set<string>): Shot {
  const raw = isRaw(value) ? value : {}
  const bodies = keptBodies(raw.bodies)
  const parts = items<Placement>(raw.parts, ['x', 'y', 'z']).filter((part) => {
    const known = typeof part.libraryId === 'string' && libraryPart(part.libraryId) !== undefined
    if (!known) lost?.add(String(part.libraryId))
    return known
  })
  return { bodies, groups: keptGroups(raw.groups, bodies), parts, traces: items<TraceEnds>(raw.traces, BOX), vias: items<Via>(raw.vias, ['x', 'y', 'z']) }
}

export function isEmpty(shot: Shot): boolean {
  return shot.bodies.length + shot.parts.length + shot.traces.length + shot.vias.length === 0
}

/** The highest number at the end of these ids, so new ids start above it. */
export function highestId(ids: Iterable<string>): number {
  let highest = 0
  for (const id of ids) highest = Math.max(highest, Number(/\d+$/.exec(id)?.[0] ?? 0))
  return highest
}

export function shotIds(shot: Shot): string[] {
  return [...shot.bodies, ...shot.groups, ...shot.parts, ...shot.traces, ...shot.vias].map((item) => item.id)
}
