import { describe, expect, it } from 'vitest'
import { ContextMachine, type AxisWords, type RawMove } from './classify'

const XY: AxisWords = { x: true, y: true, z: false, e: false }
const XYZ: AxisWords = { x: true, y: true, z: true, e: false }
const X: AxisWords = { x: true, y: false, z: false, e: false }
const Z: AxisWords = { x: false, y: false, z: true, e: false }

function move(from: [number, number, number], to: [number, number, number], words: AxisWords): RawMove {
  return {
    x0: from[0], y0: from[1], z0: from[2], x1: to[0], y1: to[1], z1: to[2],
    e: 0, arc: false, helical: false, xyWords: words.x || words.y,
  }
}

function run(ctx: ContextMachine, m: RawMove, words: AxisWords) {
  const type = ctx.classifyMove(m)
  ctx.afterMove(words)
  return type
}

describe('U1 macro wipe', () => {
  it('ends before the pick move', () => {
    const ctx = new ContextMachine()
    ctx.onMarker({ kind: 'placing', label: 'Placing PCB #1', partKind: 'PCB', number: 1 })
    ctx.onMarker({ kind: 'pnp_header', label: 'Pick and Place: PCB', partKind: 'PCB' })
    ctx.onMarker({ kind: 'wipe', label: 'Nozzle Wipe Sequence' })
    // MOVE_TO_DISCARD_FILAMENT_POSITION, the E-only purge and ROUGHLY_CLEAN_NOZZLE_WITH_DISCARD
    // are not Moves. The next Move goes straight to the pick spot.
    expect(run(ctx, move([120, 130, 12], [30, 40, 23], XYZ), XYZ)).not.toBe('wipe')
    expect(ctx.state.wipe).toBeNull()
    expect(ctx.state.part).toBe('header')
    ctx.onMarker({ kind: 'pick_seq', label: 'Pick Sequence' })
    expect(run(ctx, move([30, 40, 23], [30, 40, 13], Z), Z)).toBe('pick')
  })

  it('returns to prinjection for the first hole move', () => {
    const ctx = new ContextMachine()
    ctx.onMarker({ kind: 'placing', label: 'Placing PCB #1', partKind: 'PCB', number: 1 })
    ctx.onMarker({ kind: 'prinjection', label: 'Starting Prinjection Sequence for PCB holes' })
    ctx.onMarker({ kind: 'wipe', label: 'Nozzle Wipe Sequence' })
    expect(run(ctx, move([120, 130, 12], [118, 128, 12], XY), XY)).toBe('prinjection')
    expect(ctx.state.wipe).toBeNull()
    expect(ctx.state.part).toBe('prinjection')
  })

  it('keeps an old U1 bed wipe a wipe until the lift after the scrub', () => {
    const ctx = new ContextMachine()
    ctx.onMarker({ kind: 'placing', label: 'Placing PCB #1', partKind: 'PCB', number: 1 })
    ctx.onMarker({ kind: 'prinjection', label: 'Starting Prinjection Sequence for PCB holes' })
    ctx.onMarker({ kind: 'wipe', label: 'Nozzle Wipe Sequence' })
    expect(run(ctx, move([120, 130, 12], [220, 15, 13], XYZ), XYZ)).toBe('wipe')
    expect(run(ctx, move([220, 15, 13], [220, 15, 3], Z), Z)).toBe('wipe')
    expect(run(ctx, move([220, 15, 3], [250, 15, 3], X), X)).toBe('wipe')
    expect(run(ctx, move([250, 15, 3], [220, 15, 3], X), X)).toBe('wipe')
    expect(run(ctx, move([220, 15, 3], [250, 15, 3], X), X)).toBe('wipe')
    expect(run(ctx, move([250, 15, 3], [250, 15, 13], Z), Z)).toBe('wipe')
    expect(ctx.state.wipe).toBeNull()
    expect(run(ctx, move([250, 15, 13], [118, 128, 13], XY), XY)).toBe('prinjection')
  })
})
