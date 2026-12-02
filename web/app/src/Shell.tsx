import { useStore } from 'zustand'
import App from './App'
import Builder from './builder/Builder'
import { modeStore } from './store/modeStore'

/** Builder first. Viewer is the app that was already here. */
export default function Shell() {
  const mode = useStore(modeStore, (s) => s.mode)
  return mode === 'viewer' ? <App /> : <Builder />
}
