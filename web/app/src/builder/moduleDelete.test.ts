import { beforeEach, describe, expect, it } from 'vitest'
import { typing } from './keys'
import { contactPick, IMPORTED, moduleStore } from './moduleStore'
import { moduleBoxes } from './ModuleScene'
import { boxStl } from './slice'

const m = moduleStore.getState

function body(x: number): string {
  m().setTool('body')
  m().clickBody(x, 0)
  m().clickBody(x + 4, 4)
  m().finishBody(2)
  return m().bodies.at(-1)!.id
}

beforeEach(() => {
  m().clear()
  moduleStore.setState({ past: [], future: [] })
})

describe('deleting in Make module', () => {
  it('deletes an STL right after it was opened, and the arrow brings it back with its contacts', () => {
    expect(m().openImportedStl('Own.stl', boxStl(0, 0, 0, 8, 6, 3), false)).toBe(true)
    expect(m().selection).toEqual([IMPORTED])
    m().placeImportedContact(0, 0, 3)
    const { imported, contacts } = m()
    m().selectBody(IMPORTED)
    m().removeSelected()
    expect([m().imported, m().contacts, m().selection]).toEqual([null, [], []])
    m().undo()
    expect(m().imported).toEqual(imported)
    expect(m().contacts).toEqual(contacts)
  })

  it('takes only the contact that was just placed, not the part under it', () => {
    m().openImportedStl('Own.stl', boxStl(0, 0, 0, 8, 6, 3), false)
    m().placeImportedContact(-2, 0, 3)
    m().placeImportedContact(2, 0, 3)
    m().removeSelected()
    expect(m().imported).not.toBeNull()
    expect(m().contacts).toEqual([{ x: -2, y: 0, z: 3 }])
    m().removeSelected()
    expect(m().message).toMatch(/^Nothing is selected/)
    expect(m().contacts).toHaveLength(1)
  })

  it('deletes a body with the contacts on it, and keeps the other body and its contact', () => {
    const first = body(0)
    const second = body(10)
    m().placeContact(2, 2)
    m().placeContact(12, 2)
    m().selectBody(first)
    m().removeSelected()
    expect(m().bodies.map((item) => item.id)).toEqual([second])
    expect(m().contacts).toEqual([{ x: 12, y: 2, z: 2 }])
    expect(m().message).toBe('Deleted 1 body and 1 contact. The arrow brings it back.')
    m().undo()
    expect(m().bodies).toHaveLength(2)
    expect(m().contacts).toHaveLength(2)
  })

  it('keeps a contact when another body still carries it', () => {
    body(0)
    const twin = body(0)
    m().placeContact(2, 2)
    m().selectBody(twin)
    m().removeSelected()
    expect(m().contacts).toHaveLength(1)
  })

  it('deletes chosen contacts only, and leaves nothing selected that is gone', () => {
    body(0)
    for (const x of [1, 2, 3]) m().placeContact(x, 2)
    m().selectBody(contactPick(0))
    m().selectBody(contactPick(2), true)
    m().removeSelected()
    expect(m().contacts.map((contact) => contact.x)).toEqual([2])
    m().selectBody(contactPick(0))
    m().clearContacts()
    expect(m().selection).toEqual([])
  })

  it('selects and deletes everything at once', () => {
    m().removeSelected()
    expect(m().past).toHaveLength(0)
    body(0)
    body(10)
    m().placeContact(2, 2)
    m().selectAll()
    expect(m().selection).toHaveLength(3)
    m().removeSelected()
    expect([m().bodies, m().contacts]).toEqual([[], []])
  })

  it('does not move a contact by numbers, and does not call that a move', () => {
    body(0)
    m().placeContact(2, 2)
    const steps = m().past.length
    m().moveSelection(1, 0, 0)
    expect(m().contacts).toEqual([{ x: 2, y: 2, z: 2 }])
    expect(m().past).toHaveLength(steps)
  })

  it('clears the page and its name, keeps saved modules, and undo brings all of it back', async () => {
    body(0)
    m().placeContact(2, 2)
    m().setName('Clear test')
    await m().save()
    const { bodies, contacts } = m()
    m().clear()
    expect([m().bodies, m().contacts, m().name, m().imported]).toEqual([[], [], '', null])
    expect(m().saved.some((module) => module.id === 'Clear test')).toBe(true)
    m().undo()
    expect([m().bodies, m().contacts, m().name]).toEqual([bodies, contacts, 'Clear test'])
    m().remove('Clear test')
  })

  it('gives contacts a box for the selection window, where the moved shape has them', () => {
    m().openImportedStl('Own.stl', boxStl(0, 0, 0, 8, 6, 3), false)
    m().placeImportedContact(0, 0, 3)
    m().selectBody(IMPORTED)
    m().moveSelection(5, 0, 0)
    const spot = moduleBoxes(m().bodies, m().imported, m().contacts).find((box) => box.pick === contactPick(0))!
    expect((spot.min.x + spot.max.x) / 2).toBeCloseTo(5)
    expect((spot.min.z + spot.max.z) / 2).toBeCloseTo(3)
  })

  it('leaves Backspace to a text field, and takes it after a file was chosen', () => {
    const target = (tagName: string, type = '') => ({ tagName, type, isContentEditable: false }) as unknown as EventTarget
    expect(typing(target('INPUT', 'text'))).toBe(true)
    expect(typing(target('INPUT', 'number'))).toBe(true)
    expect(typing(target('INPUT', 'file'))).toBe(false)
    expect(typing(target('BUTTON'))).toBe(false)
    expect(typing(null)).toBe(false)
  })
})
