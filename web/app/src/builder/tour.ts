// A tutorial: cards that lie over a page, one at a time, and ring the controls
// they are about. moduleTour.ts and builderTour.ts hold the cards of the two pages.
import { createStore, type StoreApi } from 'zustand/vanilla'
import { modeStore, type AppMode } from '../store/modeStore'
import { browserAreas, keepStore, readKept } from './keptDrawing'

export interface TourCard<Ring extends string> {
  title: string
  text: string
  /** The controls to ring, by the ids that the page passes to useRing. */
  rings: readonly Ring[]
  /** True when there is nothing to do here, so the card is passed over. */
  already?(): boolean
}

export interface TourState {
  /** The open card, or null while the tutorial is closed. */
  step: number | null
  start(): void
  close(): void
  next(): void
  back(): void
}

export interface Tour<Ring extends string> {
  cards: readonly TourCard<Ring>[]
  store: StoreApi<TourState>
}

/** `key` is where the open card is kept, `page` the page the tutorial belongs to. */
export function createTour<Ring extends string>(cards: readonly TourCard<Ring>[], key: string, page: AppMode): Tour<Ring> {
  const last = cards.length - 1
  // Only this tab, like the open page: a reload goes on where it was.
  const tab = browserAreas().slice(0, 1)
  const kept = readKept(key, tab)

  /** The next card in this direction that has something to do. */
  const from = (step: number, direction: 1 | -1): number => {
    let at = step + direction
    while (at > 0 && at < last && cards[at].already?.()) at += direction
    return Math.min(Math.max(at, 0), last)
  }

  const store = createStore<TourState>()((set, get) => ({
    step: typeof kept === 'number' && Number.isInteger(kept) && kept >= 0 && kept <= last ? kept : null,
    start() {
      set({ step: 0 })
    },
    close() {
      set({ step: null })
    },
    next() {
      const step = get().step
      if (step !== null) set({ step: step === last ? null : from(step, 1) })
    },
    back() {
      const step = get().step
      if (step !== null) set({ step: from(step, -1) })
    },
  }))

  keepStore(store, key, ['step'], (state) => [state.step], tab)

  // Leaving the page on the last card finishes the tutorial.
  modeStore.subscribe((now) => {
    if (now.mode !== page && store.getState().step === last) store.getState().close()
  })
  return { cards, store }
}
