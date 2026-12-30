// Which surface is open. The builder is the start. The viewer is the app as it
// already was: load a project and play the path. Switching does not rebuild either.
import { createStore } from 'zustand/vanilla'
import { browserAreas, keepStore, readKept } from '../builder/keptDrawing'

export type AppMode = 'builder' | 'viewer' | 'module'

export interface ModeState {
  mode: AppMode
  showBuilder(): void
  showViewer(): void
  showModule(): void
}

const KEPT = 'pnp.mode.v1'
// Only this tab: a reload stays in Make module, and a page opened anew starts in the builder.
const tab = browserAreas().slice(0, 1)

export const modeStore = createStore<ModeState>()((set) => ({
  mode: readKept(KEPT, tab) === 'module' ? 'module' : 'builder',
  showBuilder() {
    set({ mode: 'builder' })
  },
  showViewer() {
    set({ mode: 'viewer' })
  },
  showModule() {
    set({ mode: 'module' })
  },
}))

keepStore(modeStore, KEPT, ['mode'], (state) => [state.mode], tab)
