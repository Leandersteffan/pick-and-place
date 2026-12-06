// Which surface is open. The builder is the start. The viewer is the app as it
// already was: load a project and play the path. Switching does not rebuild either.
import { createStore } from 'zustand/vanilla'

export type AppMode = 'builder' | 'viewer' | 'module'

export interface ModeState {
  mode: AppMode
  showBuilder(): void
  showViewer(): void
  showModule(): void
}

export const modeStore = createStore<ModeState>()((set) => ({
  mode: 'builder',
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
