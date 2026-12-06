// The STL of each library part, loaded once. Until it arrives the builder draws
// the part's box. The subtract mesh is the pocket Slice cuts out of the housing.
import cr2032 from './meshes/CR2032.stl?url'
import cr2032Cut from './meshes/CR2032-subtract.stl?url'
import flora from './meshes/Flora.stl?url'
import floraCut from './meshes/Flora-subtract.stl?url'
import sequin from './meshes/Sequin.stl?url'
import sequinCut from './meshes/Sequin-subtract.stl?url'
import ws2812b from './meshes/WS2812b.stl?url'
import ws2812bCut from './meshes/WS2812b-subtract.stl?url'
import xiao from './meshes/Xiao.stl?url'
import xiaoCut from './meshes/Xiao-subtract.stl?url'
import type { LibraryId } from './library'

export type MeshKind = 'body' | 'subtract'

const URLS: Record<MeshKind, Record<LibraryId, string>> = {
  body: { Sequin: sequin, Xiao: xiao, WS2812b: ws2812b, Flora: flora, CR2032: cr2032 },
  subtract: { Sequin: sequinCut, Xiao: xiaoCut, WS2812b: ws2812bCut, Flora: floraCut, CR2032: cr2032Cut },
}

const loaded = new Map<string, Uint8Array>()
const pending = new Map<string, Promise<Uint8Array | null>>()

export function cachedLibraryMesh(id: string, kind: MeshKind = 'body'): Uint8Array | null {
  return loaded.get(`${kind}:${id}`) ?? null
}

/** Puts bytes in the cache: for tests that read the meshes from disk, and for saved modules. */
export function preloadLibraryMesh(id: string, kind: MeshKind, bytes: Uint8Array): void {
  loaded.set(`${kind}:${id}`, bytes)
}

/** Drops a module's cached meshes when it is deleted. */
export function forgetLibraryMesh(id: string): void {
  loaded.delete(`body:${id}`)
  loaded.delete(`subtract:${id}`)
}

export function loadLibraryMesh(id: string, kind: MeshKind = 'body'): Promise<Uint8Array | null> {
  const key = `${kind}:${id}`
  const hit = loaded.get(key)
  if (hit) return Promise.resolve(hit)
  const running = pending.get(key)
  if (running) return running
  const url = URLS[kind][id as LibraryId]
  // A saved module has no URL; its bytes are preloaded into the cache instead.
  if (!url) return Promise.resolve(null)
  const next = fetch(url)
    .then((response) => (response.ok ? response.arrayBuffer() : null))
    .then((buffer) => {
      if (!buffer) return null
      const bytes = new Uint8Array(buffer)
      loaded.set(key, bytes)
      return bytes
    })
    .catch(() => null)
    .finally(() => pending.delete(key))
  pending.set(key, next)
  return next
}
